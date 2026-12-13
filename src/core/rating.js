'use strict';
// Рейтинг «все мои» (этап 9): быстрая оценка каждого проекта из списка (без сети и без
// прогонов - иначе это часы), по одному, с прогрессом и отменой. Итог сохраняется в
// <данные>/rating-latest.json, каждая оценка - ещё и в историю проекта.

const fs = require('fs');
const path = require('path');
const { scoreProject } = require('./report');
const { listProjects } = require('./projects');
const { dataDir } = require('./settings');
const history = require('./history');
const { overall } = require('./score');
const { wellChecked } = require('./format');

const LANG_BY_EXT = { '.py': 'Python', '.js': 'JS', '.mjs': 'JS', '.cjs': 'JS', '.ts': 'JS', '.cs': 'C#', '.lua': 'Lua' };

// Языки проекта по плиткам раздела «Код» (доля строк от 10 %).
function languages(report) {
  const code = report.sections.find((s) => s.id === 'code');
  const tiles = (code && code.tiles) || [];
  const lines = new Map();
  for (const t of tiles) {
    const l = LANG_BY_EXT[path.extname(t.file).toLowerCase()];
    if (l) lines.set(l, (lines.get(l) || 0) + t.lines);
  }
  const total = [...lines.values()].reduce((a, b) => a + b, 0);
  return [...lines].filter(([, n]) => n >= total * 0.1).sort((a, b) => b[1] - a[1]).map(([l]) => l);
}

// Покрытие ветвей и мутанты из раздела «Тесты» (прогоны deepScore) - для бота n8n (/code, 30.11): cover {core, all} -
// худший процент среди языков (честно против порогов 90/80), mutants {total, caught} - первый прогон с итогом.
// Замера не было - null (не 0: «не мерили» и «0 %» - разные вещи).
function testFacts(report) {
  const t = (report.sections || []).find((s) => s.id === 'tests') || {};
  const runs = Array.isArray(t.runs) ? t.runs : [];
  const cov = runs.filter((r) => r && r.coverage);
  const worst = (k) => {
    const v = cov.map((r) => r.coverage[k] && r.coverage[k].branches).filter((x) => typeof x === 'number');
    return v.length ? Math.min(...v) : null;
  };
  const core = worst('core');
  const all = worst('all');
  const m = runs.find((r) => r && r.mutants && typeof r.mutants.total === 'number' && typeof r.mutants.caught === 'number');
  return {
    cover: core === null && all === null ? null : { core, all },
    mutants: m ? { total: m.mutants.total, caught: m.mutants.caught } : null,
  };
}

// Рейтинг сравнивает только то, что проверено толком (Б19, ответ «1»): раздел, где сделано не больше половины
// проверок, в строке - null («мало проверено»), и в общий балл рейтинга не идёт. «Модели» с весом - своя колонка.
function row(p, report) {
  const tf = testFacts(report);
  const good = report.sections.filter((s) => wellChecked(s));
  const mdl = report.extras && report.extras.models;
  const models = mdl && mdl.weight && typeof mdl.score === 'number' ? mdl.score : null;
  const ov = overall(good, models === null ? [] : [{ id: 'models', weight: mdl.weight, score: models }]);
  return {
    path: p.path, rel: p.rel, name: p.name, title: p.title, group: p.group,
    langs: languages(report),
    overall: ov.score,
    overallAll: report.overall.score,
    checkedWeight: ov.checkedWeight,
    sections: Object.fromEntries(report.sections.map((s) => [s.id, wellChecked(s) ? s.score : null])),
    checked: Object.fromEntries(report.sections.map((s) => [s.id, s.checked ? [s.checked.done, s.checked.total] : null])),
    models,
    counts: report.counts,
    cover: tf.cover,
    mutants: tf.mutants,
  };
}

function ratingFile(opts = {}, full = false) {
  return path.join(opts.dataDir || dataDir(opts.env), full ? 'rating-full-latest.json' : 'rating-latest.json');
}

// opts: { settings, signal, progress(step, extra), score (для тестов), saveHistory, full }
// full - полный прогон: тесты каждого проекта (deepScore, часы) - «ночной прогон по одной кнопке» (ответ Алексея
// 26.10); итог отдельно от быстрого (rating-full-latest.json), у строки - время прогона.
async function rateAll(settings, opts = {}) {
  const projects = listProjects(settings);
  const rows = [];
  const errors = [];
  const full = !!opts.full;
  const quick = (dir) => scoreProject(dir, Object.assign({}, settings, { quick: true }));
  const deep = (dir) => require('./deep').deepScore(dir, Object.assign({}, settings, { signal: opts.signal, parts: { tests: true } }));
  const score = opts.score || (full ? deep : quick);
  for (let i = 0; i < projects.length; i++) {
    if (opts.signal && opts.signal.aborted) break;
    const p = projects[i];
    if (opts.progress) opts.progress('rating.project', { i: i + 1, n: projects.length, name: p.title });
    try {
      const t0 = Date.now();
      const rep = await score(p.path);
      rows.push(Object.assign(row(p, rep), full ? { seconds: Math.round((Date.now() - t0) / 1000) } : {}));
      if (opts.saveHistory !== false) history.save(rep, settings);
    } catch (e) {
      errors.push({ path: p.path, error: String(e.message || e) });
    }
    await new Promise((r) => setImmediate(r));
  }
  const result = { date: new Date().toISOString(), full, total: projects.length, done: rows.length, cancelled: !!(opts.signal && opts.signal.aborted), rows, errors };
  try {
    fs.mkdirSync(path.dirname(ratingFile(settings, full)), { recursive: true });
    fs.writeFileSync(ratingFile(settings, full), JSON.stringify(result));
  } catch { /* рейтинг всё равно вернётся странице */ }
  return result;
}

function lastRating(settings = {}, full = false) {
  try { return JSON.parse(fs.readFileSync(ratingFile(settings, full), 'utf8')); } catch { return null; }
}

module.exports = { rateAll, lastRating, languages, row, ratingFile, testFacts };
