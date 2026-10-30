'use strict';
// Модели (добавка Алексея 25.10 22:55) - отдельный блок без баллов: обученные модели проекта.
// Находит файлы моделей (.npz .pt .pth .onnx .safetensors .h5), их размер и число параметров
// (npz и safetensors - по заголовкам, без загрузки весов), заявленные метрики (README, паспорта
// *.json, отчёты) и сравнивает с порогом своего типа (память ml-model-quality-thresholds):
// хорошо / приемлемо / слабо. Метрика без теста на отложенной выборке - «качество не замерено».
// Тяжёлые файлы в git без LFS (больше 10 МБ) - находка. Только чтение.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { finding, check } = require('../format');
const { register } = require('../messages');
const { ctxOf } = require('../context');

const MODEL_EXT = new Set(['.npz', '.pt', '.pth', '.onnx', '.safetensors', '.h5', '.keras']);
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', 'build_env', '.ci-venv', '__pycache__', 'dist', 'build', 'wip', 'coverage', 'test-results']);
const HEAVY = 10 * 1024 * 1024;

// Пороги: тип -> метрика -> [хорошо от, приемлемо от] (для «меньше - лучше» - lower: true).
const RULES = [
  { type: 'binary', re: /спам|spam|бинарн|binary/i, metrics: { accuracy: [95, 90], f1: [0.9, 0.8] } },
  { type: 'multiclass', re: /тональн|sentiment|многоклас|multiclass|класс[аов]* текст/i, metrics: { accuracy: [85, 75], f1: [0.85, 0.75] } },
  { type: 'ner', re: /\bNER\b|именован|named entit|сущност/i, metrics: { f1: [0.85, 0.75] } },
  { type: 'translation', re: /перевод|translat|переводчик/i, metrics: { bleu: [40, 25], chrf: [60, 45] } },
  { type: 'mnist', re: /MNIST|цифр|digit/i, metrics: { accuracy: [99, 98] } },
  { type: 'drawing', re: /рисун|drawing|quick.?draw|угадай/i, metrics: { top1: [85, 75], top3: [95, 85], accuracy: [85, 75] } },
  { type: 'gan', re: /\bGAN\b|генератор изображ/i, metrics: { recognized: [90, 75] } },
  { type: 'anomaly', re: /аномал|anomal|брак|defect/i, metrics: { auc: [0.95, 0.85], recall: [0.9, 0.8] } },
  { type: 'cluster', re: /кластер|cluster/i, metrics: { silhouette: [0.5, 0.25] } },
  { type: 'game', re: /паспорт|passport|winrate|побед|vs random|против случайн/i, metrics: { winrate: [95, 80] } },
];
// Метрика в тексте: «accuracy 97.5 %», «F1 0,88», «BLEU 31», «top-1 82 %».
const METRIC_RE = [
  ['accuracy', /(?:accuracy|точность|acc)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*%/i],
  ['f1', /(?:macro-?F1|entity F1|F1)\s*[:=]?\s*(0[.,]\d+|1[.,]0+)/i],
  ['bleu', /BLEU\s*[:=]?\s*(\d+(?:[.,]\d+)?)/i],
  ['chrf', /chrF\s*[:=]?\s*(\d+(?:[.,]\d+)?)/i],
  ['top1', /top-?1\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*%/i],
  ['top3', /top-?3\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*%/i],
  ['auc', /(?:ROC-?AUC|AUC)\s*[:=]?\s*(0[.,]\d+)/i],
  ['recall', /(?:recall|полнота)\s*[:=]?\s*(0[.,]\d+)/i],
  ['silhouette', /silhouette\s*[:=]?\s*(-?0[.,]\d+)/i],
  ['winrate', /(?:побед[аы]?|winrate|win rate)[^\d\n]{0,40}(\d+(?:[.,]\d+)?)\s*%/i],
  ['recognized', /(?:узна[её]т|recogni[sz]ed)[^\d\n]{0,30}(\d+(?:[.,]\d+)?)\s*%/i],
];
const HELDOUT_RE = /held.?out|holdout|test[_ ]?set|отложенн|val(?:idation)?[_ ]?set|паспорт|passport|eval_set|фиксированн\w* выборк/i;
const TRAINING_RE = /учебн|training only|для учёбы|toy model|игрушечн/i;

register({
  messages: {
    'models.weak': {
      ru: { title: 'Модель слабая: {model} - {metric} {value} (порог «приемлемо» {ok})', why: 'Для своего типа ({type}) модель не дотягивает до приемлемого уровня.', fix: 'Доучить или честно пометить «учебная» и убрать из меню.' },
      en: { title: 'Weak model: {model} - {metric} {value} (acceptable from {ok})', why: 'For its type ({type}) the model does not reach the acceptable level.', fix: 'Train it more or honestly mark it "training only" and remove it from the menu.' },
    },
    'models.unmeasured': {
      ru: { title: 'Качество моделей не замерено на отложенной выборке: {count}', why: 'Нет теста с фиксированной отложенной выборкой и порогом - цифра в README может быть на обучении.', fix: 'Добавить тест-паспорт: фиксированная выборка, метрика, порог; модели: {list}.' },
      en: { title: 'Model quality not measured on held-out data: {count}', why: 'No test with a fixed held-out set and a threshold - the README number may be on training data.', fix: 'Add a passport test: fixed set, metric, threshold; models: {list}.' },
    },
    'models.heavy': {
      ru: { title: 'Тяжёлые модели в git без LFS: {count}', why: 'Файл больше 10 МБ в истории git навсегда раздувает репозиторий и выкладку.', fix: 'Хранить в выпуске или в Git LFS: {list}.' },
      en: { title: 'Heavy models in git without LFS: {count}', why: 'A file over 10 MB in git history bloats the repository forever.', fix: 'Keep it in a release or in Git LFS: {list}.' },
    },
  },
  checks: {
    mFound: { ru: 'Модели найдены', en: 'Models found' },
    mQuality: { ru: 'Качество по порогу своего типа', en: 'Quality by the threshold of its type' },
    mHeldOut: { ru: 'Замер на отложенной выборке', en: 'Measured on held-out data' },
    mLfs: { ru: 'Тяжёлые файлы не в git (или в LFS)', en: 'Heavy files not in git (or in LFS)' },
  },
  notes: {
    'models-count': { ru: 'моделей: {count}', en: 'models: {count}' },
    'no-metrics': { ru: 'метрик не нашлось', en: 'no metrics found' },
  },
});

function walk(root, rel = '', out = [], depth = 0) {
  if (depth > 7 || out.length > 300) return out;
  let entries = [];
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP.has(e.name) && !/(^|\/)tests?\/fixtures$/.test(r)) walk(root, r, out, depth + 1); } else if (e.isFile() && MODEL_EXT.has(path.extname(e.name).toLowerCase())) out.push(r);
  }
  return out;
}

// Число параметров по заголовку .npy: shape из словаря заголовка.
function npyParams(header) {
  const m = String(header).match(/'shape':\s*\(([^)]*)\)/);
  if (!m) return null;
  const dims = m[1].split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  return dims.reduce((a, b) => a * b, 1);
}

// .npz - это zip из .npy: читаем центральный каталог и заголовок каждого массива.
function npzParams(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65536 + 22);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) return null;
    const count = tail.readUInt16LE(eocd + 10);
    let cdOff = tail.readUInt32LE(eocd + 16);
    const cdSize = tail.readUInt32LE(eocd + 12);
    if (cdOff === 0xffffffff) return null;
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOff);
    let total = 0;
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      const method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20);
      const nlen = cd.readUInt16LE(p + 28);
      const xlen = cd.readUInt16LE(p + 30);
      const clen = cd.readUInt16LE(p + 32);
      const local = cd.readUInt32LE(p + 42);
      p += 46 + nlen + xlen + clen;
      const lh = Buffer.alloc(30);
      fs.readSync(fd, lh, 0, 30, local);
      const dataOff = local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      const chunk = Buffer.alloc(Math.min(4096, csize || 4096));
      fs.readSync(fd, chunk, 0, chunk.length, dataOff);
      let head = chunk;
      if (method === 8) { try { head = zlib.inflateRawSync(chunk, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return null; } }
      const n = npyParams(head.slice(0, 1024).toString('latin1'));
      if (n === null) return null;
      total += n;
    }
    return total;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// .safetensors: 8 байт длины и JSON заголовка с формами тензоров.
function safetensorsParams(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const lenBuf = Buffer.alloc(8);
    fs.readSync(fd, lenBuf, 0, 8, 0);
    const len = Number(lenBuf.readBigUInt64LE(0));
    if (len <= 0 || len > 50 * 1024 * 1024) return null;
    const hb = Buffer.alloc(len);
    fs.readSync(fd, hb, 0, len, 8);
    const head = JSON.parse(hb.toString('utf8'));
    return Object.entries(head).filter(([k]) => k !== '__metadata__').reduce((a, [, v]) => a + (v.shape || []).reduce((x, y) => x * y, 1), 0);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function paramsOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.npz') return npzParams(file);
  if (ext === '.safetensors') return safetensorsParams(file);
  return null;
}

// Метрики из текста: [{ metric, value, type, at }]; тип - по словам рядом (в той же строке
// или в заголовке раздела выше).
function metricsFrom(text, file) {
  const out = [];
  let heading = '';
  for (const [i, line] of String(text).split(/\r?\n/).entries()) {
    if (/^\s*#{1,6}\s/.test(line) || /^\s*"[\w ]+":\s*\{/.test(line)) heading = line;
    for (const [metric, re] of METRIC_RE) {
      const m = line.match(re);
      if (!m) continue;
      const value = Number(m[1].replace(',', '.'));
      const ctx = `${heading} ${line} ${file}`;
      const rule = RULES.find((r) => r.re.test(ctx) && r.metrics[metric]);
      out.push({ metric, value, type: rule ? rule.type : null, at: `${file}:${i + 1}`, line });
    }
  }
  return out;
}

function verdict(type, metric, value) {
  const rule = RULES.find((r) => r.type === type);
  if (!rule || !rule.metrics[metric]) return null;
  const [good, ok] = rule.metrics[metric];
  return { verdict: value >= good ? 'good' : value >= ok ? 'ok' : 'weak', good, ok };
}

// Паспорт игрового ИИ (aikit): уровни с победами против случайного и против бота.
// Хорошо: сильный >= 95 % против случайного и уровни растут; слабо: сильный не сильнее среднего.
function passportOf(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const lv = j && j.levels && typeof j.levels === 'object' ? j.levels : null;
  if (!lv) return null;
  const names = Object.keys(lv);
  const top = lv.strong || lv[names[names.length - 1]];
  const mid = lv.medium || (names.length > 1 ? lv[names[names.length - 2]] : null);
  const vr = top && top.vs_random && typeof top.vs_random.win === 'number' ? top.vs_random.win * 100 : null;
  if (vr === null) return null;
  const score = (x) => (x && x.vs_bot ? x.vs_bot.win + (x.vs_bot.draw || 0) / 2 : null);
  const grows = !mid || score(top) === null || score(mid) === null || score(top) >= score(mid);
  const verdictV = !grows ? 'weak' : vr >= 95 ? 'good' : vr >= 80 ? 'ok' : 'weak';
  return { metric: 'winrate', value: Math.round(vr * 10) / 10, type: 'game', verdict: verdictV, grows, heldOut: Number(j.eval_rounds) > 0 || !!j.ci95 };
}

// Паспорт игры на очки (2048: results.{random, corner, novice, medium, strong}.avg_score, eval.seed):
// сильный уровень против лучшего простого бота (random/corner/greedy). Решение Claude 30.10 (ревью Б8):
// хорошо - в 2 раза и больше и уровни растут, приемлемо - в 1,2 раза, иначе слабо.
const BASELINES = new Set(['random', 'corner', 'greedy', 'simple', 'baseline']);
function scorePassportOf(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const res = j && j.results && typeof j.results === 'object' ? j.results : null;
  if (!res) return null;
  const names = Object.keys(res).filter((k) => res[k] && typeof res[k].avg_score === 'number');
  const levels = names.filter((k) => !BASELINES.has(k));
  const bases = names.filter((k) => BASELINES.has(k));
  if (!levels.length || !bases.length) return null;
  const top = res.strong ? 'strong' : levels[levels.length - 1];
  const base = Math.max(...bases.map((k) => res[k].avg_score));
  if (!(base > 0)) return null;
  const ratio = res[top].avg_score / base;
  const scores = levels.map((k) => res[k].avg_score);
  const grows = scores.every((s, i) => i === 0 || s >= scores[i - 1]);
  const verdictV = !grows ? 'weak' : ratio >= 2 ? 'good' : ratio >= 1.2 ? 'ok' : 'weak';
  const ev = j.eval || {};
  return { metric: 'score', value: Math.round(res[top].avg_score), ratio: Math.round(ratio * 10) / 10, type: 'game', verdict: verdictV, grows, heldOut: Number(ev.games) > 0 && ev.seed !== undefined };
}

function list(items, max = 3) {
  return items.slice(0, max).join(', ') + (items.length > max ? ', ...' : '');
}

// Возвращает блок extras.models или null, если моделей нет.
function analyze(root, opts = {}) {
  const ctx = ctxOf(root, opts);
  // Модели в git - главные; файлы из папок под .gitignore (runs/, части паспорта) не считаются, если
  // в git модели есть (ревью 30.10, Б8: 42 «модели» у 2048 вместо 2).
  const isModel = (f) => MODEL_EXT.has(path.posix.extname(f).toLowerCase()) && !/(^|\/)(tests?|__tests__)\//.test(f) && !/(^|\/)tests?\/fixtures\//.test(f);
  const trackedModels = ctx.git ? ctx.files.filter(isModel) : [];
  const modelFiles = trackedModels.length ? trackedModels : walk(root).filter((f) => !/(^|\/)(tests?|__tests__)\//.test(f));
  if (modelFiles.length === 0) return null;
  const files = ctx.own();
  const docs = files.filter((f) => /(^|\/)(README[^/]*\.md|[^/]*passport[^/]*\.json|[^/]*паспорт[^/]*\.(json|md)|reports?\/[^/]+\.(md|json)|docs\/[^/]+\.md|MODELS?\.md)$/i.test(f));
  const metrics = docs.flatMap((f) => metricsFrom(ctx.read(f) || '', f));
  const tests = files.filter((f) => /(^|\/)(tests?|__tests__)\//.test(f) || /test_[^/]+\.py$/.test(f));
  const testText = tests.slice(0, 800).map((f) => ctx.read(f) || '').join('\n');
  const heldOut = HELDOUT_RE.test(testText) && /(>=|assert[^\n]{0,80}>|assertGreater)/.test(testText);
  const readme = files.filter((f) => /README[^/]*\.md$/i.test(f)).map((f) => ctx.read(f) || '').join('\n');
  const lfs = (ctx.read('.gitattributes') || '').split(/\r?\n/).filter((l) => /filter=lfs/.test(l)).map((l) => l.split(/\s+/)[0]);
  const tracked = new Set(ctx.files);
  const tiles = [];
  for (const f of modelFiles) {
    const full = path.join(root, f);
    const bytes = fs.statSync(full).size;
    const name = path.basename(f, path.extname(f));
    const key = name.toLowerCase().replace(/[_-]?(model|weights|best|final|v\d+)$/i, '');
    // Метрика модели: строка, где упомянуто имя файла / модели, иначе - любая метрика проекта.
    const own = metrics.filter((m) => m.line.toLowerCase().includes(key) || m.at.toLowerCase().includes(key));
    let pick = (own.length ? own : metrics).find((m) => m.type) || null;
    let v = pick ? verdict(pick.type, pick.metric, pick.value) : null;
    let held = !!(v && heldOut);
    // Паспорт рядом с моделью (<имя>.json или <имя без суффикса уровня>.json) - главнее README.
    const dir = path.posix.dirname(f);
    const baseKey = name.toLowerCase().replace(/_(novice|easy|medium|strong|hard|weak)$/i, '');
    const near = files.filter((x) => path.posix.dirname(x) === dir && /passport[^/]*\.json$|паспорт[^/]*\.json$/i.test(x));
    const pj = [`${dir}/${name}.json`, `${dir}/${baseKey}.json`, ...near].find((x) => tracked.has(x) || fs.existsSync(path.join(root, x)));
    const ptext = pj ? (ctx.read(pj) || (() => { try { return fs.readFileSync(path.join(root, pj), 'utf8'); } catch { return ''; } })()) : '';
    const pass = pj ? (passportOf(ptext) || scorePassportOf(ptext)) : null;
    if (pass) {
      // Игра на очки: метрика - во сколько раз сильный уровень лучше простого бота (пороги 1,2 и 2).
      pick = pass.metric === 'score' ? { metric: 'score ×bot', value: pass.ratio, type: 'game', at: pj } : { metric: pass.metric, value: pass.value, type: 'game', at: pj };
      v = pass.metric === 'score' ? { verdict: pass.verdict, ok: 1.2, good: 2 } : { verdict: pass.verdict, ok: 80, good: 95 };
      held = pass.heldOut;
    }
    const training = TRAINING_RE.test(readme.split(/\r?\n/).filter((l) => l.toLowerCase().includes(key)).join(' '));
    tiles.push({
      model: name, file: f, sizeMB: Math.round((bytes / 1048576) * 10) / 10, params: paramsOf(full),
      type: pick ? pick.type : null, metric: pick ? pick.metric : null, value: pick ? pick.value : null, at: pick ? pick.at : null,
      verdict: v ? v.verdict : 'unmeasured', ok: v ? v.ok : null, good: v ? v.good : null,
      heldOut: held, training, levelsGrow: pass ? pass.grows : null,
      heavy: tracked.has(f) && bytes > HEAVY && !lfs.some((pat) => new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(path.posix.basename(f)) || f.startsWith(pat.replace(/\*.*$/, ''))),
    });
  }
  const findings = [];
  const weak = tiles.filter((x) => x.verdict === 'weak' && !x.training);
  for (const w of weak.slice(0, 3)) findings.push(finding('B', 'models.weak', { file: w.at ? w.at.split(':')[0] : w.file, params: { model: w.model, metric: w.metric, value: w.value, ok: w.ok, type: w.type } }));
  const unmeasured = tiles.filter((x) => !x.training && (x.verdict === 'unmeasured' || !x.heldOut));
  if (unmeasured.length) findings.push(finding('V', 'models.unmeasured', { params: { count: unmeasured.length, list: list(unmeasured.map((x) => x.model)) } }));
  const heavy = tiles.filter((x) => x.heavy);
  if (heavy.length) findings.push(finding('B', 'models.heavy', { params: { count: heavy.length, list: list(heavy.map((x) => `${x.file} (${x.sizeMB} MB)`)) } }));
  const checks = [
    check('mFound', 'ok', 'models-count', { count: tiles.length }),
    metrics.length ? check('mQuality', weak.length ? 'fail' : 'ok') : check('mQuality', 'skip', 'no-metrics'),
    check('mHeldOut', unmeasured.length ? 'fail' : 'ok'),
    check('mLfs', heavy.length ? 'fail' : 'ok'),
  ];
  return { id: 'models', checks, findings, tiles };
}

module.exports = { analyze, passportOf, scorePassportOf, metricsFrom, verdict, npyParams, npzParams, safetensorsParams, RULES };
