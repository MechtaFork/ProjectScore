'use strict';
// ProjectScore сам пишет тесты (задание 83, П-725) - без ИИ, кодом:
//   1. пробник языка находит чистые функции и записывает их ответы на граничных и случайных
//      (с зерном) входах;
//   2. из ответов - файлы тестов (характеризация);
//   3. два прогона на настоящем коде: остаются тесты, прошедшие оба раза;
//   4. мутанты в строках проверяемых функций: тест остаётся, только если ловит хотя бы одного,
//      и только если ловит что-то, чего не ловят уже взятые;
//   5. итоговые файлы с пометкой «что ловит», ещё один прогон, патч.
// Проект только читается: всё во временной копии.

const fs = require('fs');
const path = require('path');
const common = require('../tests/common');
const { runAsync } = require('../run');
const { makeContext } = require('../context');
const { mutate } = require('./mutants');
const sel = require('./select');
const { makePatch } = require('./patch');

const VERSION = require('../../../package.json').version;
const SEED = 20261213;

function languages() {
  return {
    python: require('./python'),
    js: require('./javascript'),
    lua: require('./lua'),
    csharp: require('./csharp'),
  };
}

function writeAll(dir, files) {
  for (const f of files) {
    const p = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, f.content);
  }
}

// «что ловит»: строка для шапки файла и страницы.
function killNote(kills, mutantsByKey) {
  const list = kills.map((k) => mutantsByKey.get(k)).filter(Boolean);
  const shown = list.slice(0, 3).map((m) => `line ${m.line} \`${m.desc}\``).join(', ');
  return `catches ${list.length} mutant${list.length === 1 ? '' : 's'}: ${shown}${list.length > 3 ? ', ...' : ''}`;
}

// Один язык. Возвращает { lang, found, written, kept, dropped, mutants, files, notes }.
async function generateLang(root, mod, opts, base) {
  const progress = (s) => { if (opts.onProgress) opts.onProgress(s); };
  const result = { lang: mod.lang, found: true, written: 0, kept: [], dropped: [], skipped: [], mutants: { total: 0, caught: 0 }, files: [], notes: [] };
  const copy = common.copyProject(root, { files: opts.copyFiles });
  const ctx = {
    root, dir: copy.dir, base: copy.base, files: base.files, read: base.read, seed: opts.seed || SEED, signal: opts.signal,
    run: opts.runAsync || runAsync, python: opts.python || require('../tests/python').findPython(root).exe,
    testTimeout: opts.testTimeout, probeTimeout: opts.probeTimeout, progress,
  };
  try {
    if (mod.prepare) {
      progress(`gen.${mod.lang}.build`);
      const p = await mod.prepare(ctx);
      if (p && p.error) { result.notes.push(p.error); return result; }
    }
    progress(`gen.${mod.lang}.probe`);
    const pr = await mod.probe(ctx);
    if (pr.error) { result.notes.push(pr.error); return result; }
    result.skipped = pr.skipped || [];
    for (const d of pr.dropped || []) result.dropped.push({ target: `${d.file}: ${d.name}`, why: d.why });
    if (!pr.targets.length) { result.notes.push('no-targets'); return result; }

    // 2-3. Все кандидаты, два прогона на настоящем коде.
    const draft = mod.files(pr.targets, new Map(), VERSION);
    writeAll(copy.dir, draft);
    const all = draft.flatMap((f) => f.tests);
    result.written = all.length;
    const paths = draft.map((f) => f.path);
    progress(`gen.${mod.lang}.check`);
    const r1 = await mod.runTests(ctx, paths);
    const r2 = await mod.runTests(ctx, paths);
    if (r1.error || r1.buildFailed) { result.notes.push(r1.error || 'build-failed'); return result; }
    const st = sel.stable(all.map((t) => t.id), r1.results, r2.results);
    for (const d of st.dropped) result.dropped.push({ test: d.id, why: d.why });
    const okSet = new Set(st.ok);
    const live = all.filter((t) => okSet.has(t.id));

    // 4. Мутанты по строкам проверяемых функций.
    progress(`gen.${mod.lang}.mutants`);
    const bySource = new Map();
    for (const t of live) {
      const src = t.target.file;
      if (!bySource.has(src)) bySource.set(src, []);
      bySource.get(src).push(t);
    }
    const maxMutants = opts.maxMutants || mod.maxMutants || 150;
    const perFunction = opts.perFunction || 8;
    const mutants = [];
    for (const [src, tests] of [...bySource].sort((a, b) => a[0].localeCompare(b[0]))) {
      const abs = path.join(copy.dir, src);
      const text = fs.readFileSync(abs, 'utf8');
      const seen = new Set();
      for (const t of tests) {
        const key = `${t.target.start}-${t.target.end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const m of mutate(text, mod.mutLang, t.target.start, t.target.end, perFunction)) {
          mutants.push({ key: `${src}:${m.line}:${m.col}:${m.desc}`, file: src, line: m.line, col: m.col, desc: m.desc, text: m.text, tests });
        }
      }
    }
    const chosen = mutants.slice(0, maxMutants);
    const testFiles = (tests) => [...new Set(tests.map((t) => t.id.split('::')[0]))];
    for (let i = 0; i < chosen.length; i++) {
      if (opts.signal && opts.signal.aborted) { result.notes.push('cancelled'); break; }
      const m = chosen[i];
      progress(`gen.${mod.lang}.mutant ${i + 1}/${chosen.length}`);
      const abs = path.join(copy.dir, m.file);
      const orig = fs.readFileSync(abs, 'utf8');
      fs.writeFileSync(abs, m.text);
      try {
        if (mod.afterMutate) await mod.afterMutate(ctx, m);
        const run = await mod.runTests(ctx, testFiles(m.tests));
        m.killedBy = run.error ? [] : sel.killers(m.tests.map((t) => t.id), run);
        m.broken = !!run.buildFailed;
      } finally {
        fs.writeFileSync(abs, orig);
      }
    }
    if (mod.afterMutate) await mod.afterMutate(ctx, null);
    const valid = chosen.filter((m) => !m.broken && m.killedBy);
    const pick = sel.select(live.map((t) => t.id), valid);
    for (const d of pick.dropped) result.dropped.push({ test: d.id, why: d.why });
    result.mutants = { total: valid.length, caught: pick.caught, broken: chosen.filter((m) => m.broken).length, more: Math.max(0, mutants.length - chosen.length) };

    // 5. Итоговые файлы: только оставшиеся, с пометкой «что ловит».
    const byKey = new Map(valid.map((m) => [m.key, m]));
    const keptIds = new Map(pick.kept.map((k) => [k.id, k.kills]));
    const notes = new Map([...keptIds].map(([id, kills]) => [id, killNote(kills, byKey)]));
    const finalTargets = live.filter((t) => keptIds.has(t.id)).map((t) => t.target);
    if (!finalTargets.length) return result;
    const final = mod.files(finalTargets, notes, VERSION);
    for (const f of draft) { try { fs.unlinkSync(path.join(copy.dir, f.path)); } catch { /* уже нет */ } }
    writeAll(copy.dir, final);
    progress(`gen.${mod.lang}.final`);
    const last = await mod.runTests(ctx, final.map((f) => f.path));
    for (const f of final) {
      const tests = f.tests.filter((t) => last.results.get(t.id) === 'pass');
      for (const t of f.tests) if (last.results.get(t.id) !== 'pass') result.dropped.push({ test: t.id, why: 'fails-on-real-code' });
      if (!tests.length) continue;
      result.files.push({ path: f.path, content: f.content, lang: mod.lang });
      for (const t of tests) {
        const kills = keptIds.get(t.id).map((k) => byKey.get(k)).map((m) => ({ file: m.file, line: m.line, desc: m.desc }));
        result.kept.push({ id: t.id, file: f.path, target: `${t.target.file}: ${t.target.label || `${t.target.cls ? `${t.target.cls}.` : ''}${t.target.name}`}`, cases: (t.target.cases || []).length, kills });
      }
    }
    return result;
  } finally {
    common.removeTmp(copy.base);
  }
}

// Все языки проекта. opts: { langs, signal, onProgress, runAsync, maxMutants, seed }.
async function generate(dir, opts = {}) {
  const root = path.resolve(dir);
  const base = makeContext(root);
  const read = (f) => base.read(f);
  const out = { project: path.basename(root), root, version: VERSION, langs: [], files: [], patch: '' };
  const want = opts.langs || Object.keys(languages());
  for (const [name, mod] of Object.entries(languages())) {
    if (!want.includes(name)) continue;
    if (opts.signal && opts.signal.aborted) break;
    if (!mod.found(base.files, read)) continue;
    const r = await generateLang(root, mod, opts, { files: base.files, read });
    out.langs.push(r);
    out.files.push(...r.files);
  }
  out.written = out.langs.reduce((a, l) => a + l.written, 0);
  out.kept = out.langs.reduce((a, l) => a + l.kept.length, 0);
  out.patch = makePatch(out.files, (p) => { const t = read(p); return t === undefined ? null : t; });
  return out;
}

module.exports = { generate, generateLang, languages, killNote, VERSION, SEED };
