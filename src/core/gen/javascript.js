'use strict';
// Предложенные тесты для JavaScript (задание 83): модули CommonJS, ES-модули и скрипты страниц
// (через vm). Тесты - node:test без новых зависимостей проекта: `node --test tests/score-gen`.

const path = require('path');
const common = require('../tests/common');
const jsStatic = require('../tests/js');
const { parseLines } = require('./python');

const PROBE = path.join(__dirname, 'js', 'probe.js');
const SKIP_DIR_RE = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|examples?|docs?|node_modules|vendor|vendors|third_party|dist|build|out|coverage|wip|_wip|scripts|tools|bin|\.\w+)\//i;
const SKIP_FILE_RE = /(\.min\.js|\.bundle\.js|\.config\.[cm]?js|(^|\/)(gulpfile|gruntfile|webpack|rollup|vite|babel|eslint|jest|playwright|karma|sw|service-worker|preload|main)\.[cm]?js)$/i;
const MAX_FILES = 40;

function isEsm(file, text, typeModule) {
  if (file.endsWith('.mjs')) return true;
  if (file.endsWith('.cjs')) return false;
  if (/^\s*(import\s[^(]|export\s)/m.test(text)) return true;
  return typeModule && !/\bmodule\.exports\b|\bexports\.\w+\s*=/.test(text);
}

// Как грузить: cjs (есть module.exports / exports.x), esm, script (страница без модулей).
function modeOf(file, text, typeModule) {
  if (file.endsWith('.cjs')) return 'cjs';
  if (isEsm(file, text, typeModule)) return 'esm';
  if (/\bmodule\.exports\b|\bexports\.\w+\s*=/.test(text)) return 'cjs';
  return 'script';
}

function typeModuleOf(read) {
  try { return JSON.parse(read('package.json') || '{}').type === 'module'; } catch { return false; }
}

function sources(files, read) {
  const typeModule = typeModuleOf(read);
  const out = [];
  for (const f of files) {
    if (!/\.[cm]?js$/.test(f) || SKIP_DIR_RE.test(f) || SKIP_FILE_RE.test(f) || jsStatic.TEST_FILE_RE.test(f)) continue;
    const text = read(f);
    if (text === null || text === undefined || text.length > 400000) continue;
    if (/\brequire\(['"]electron['"]\)/.test(text)) continue;
    if (!/\bfunction\b|=>|^\s*(?:async\s+)?[\w$]+\s*\([^()]*\)\s*\{/m.test(text)) continue;   // и методы { half(n) { } }
    const mode = modeOf(f, text, typeModule);
    const cls = common.classify(f, null);
    out.push({ file: f, mode, core: cls.core, ui: cls.ui });
  }
  out.sort((a, b) => (b.core - a.core) || (a.ui - b.ui) || a.file.split('/').length - b.file.split('/').length || a.file.localeCompare(b.file));
  return out.slice(0, MAX_FILES);
}

function found(files, read) {
  return sources(files, read).length > 0;
}

async function probeFile(ctx, src) {
  const skip = [];
  const targets = [];
  const dropped = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const args = [PROBE, ctx.dir, src.file, src.mode, '--seed', String(ctx.seed)];
    if (skip.length) args.push('--skip', skip.join(','));
    const r = await ctx.run(process.execPath, args, { cwd: ctx.dir, env: ctx.env, timeout: ctx.probeTimeout || 60000, signal: ctx.signal });
    let started = null;
    let done = false;
    for (const l of parseLines(r.stdout)) {
      if (l.skipped) return { skipped: l.skipped, targets: [], dropped: [] };
      if (l.start_probe) started = l.start_probe;
      else if (l.done) done = true;
      else if (l.function) {
        started = null;
        if (l.dropped) dropped.push({ file: src.file, name: l.function, why: l.dropped });
        else if (!targets.some((t) => t.name === l.function)) targets.push(Object.assign({}, l, { file: src.file, mode: src.mode, name: l.function, prop: l.name, label: l.function === '__self__' ? '(module)' : l.function }));
      }
    }
    if (done || r.cancelled) break;
    if (started) { skip.push(started); dropped.push({ file: src.file, name: started, why: 'hangs or too slow' }); continue; }
    if (!targets.length && !dropped.length) return { skipped: r.error ? 'no node' : 'load failed', targets: [], dropped: [] };
    break;
  }
  return { targets, dropped };
}

function profileEnv(base) {
  const prof = path.join(base, 'profile');
  const env = Object.assign({}, process.env, { APPDATA: path.join(prof, 'Roaming'), LOCALAPPDATA: path.join(prof, 'Local'), HOME: prof, USERPROFILE: prof, NODE_OPTIONS: '', PROJECTSCORE_RUN: '1' });
  // Запущены из `node --test`: без этого вложенный прогон пишет не TAP, а служебный поток родителю.
  delete env.NODE_TEST_CONTEXT;
  return env;
}

async function probe(ctx) {
  ctx.env = profileEnv(ctx.base);
  const targets = [];
  const dropped = [];
  const skipped = [];
  for (const src of sources(ctx.files, ctx.read)) {
    if (ctx.signal && ctx.signal.aborted) break;
    const r = await probeFile(ctx, src);
    if (r.skipped) { skipped.push({ file: src.file, why: r.skipped }); continue; }
    targets.push(...r.targets);
    dropped.push(...r.dropped);
  }
  return { targets, dropped, skipped };
}

const flat = (f) => f.replace(/\.[cm]?js$/, '').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '');

function testPath(t) {
  return `tests/score-gen/${flat(t.file)}.test.${t.mode === 'esm' ? 'mjs' : 'cjs'}`;
}

const testName = (t) => `${t.file}: ${t.name === '__self__' ? '(module)' : t.name}`;
function testId(t) {
  return `${testPath(t)}::${testName(t)}`;
}

// Файл тестов одного исходника. notes: Map id -> «что ловит».
function render(file, mode, targets, notes = new Map(), version = '') {
  const L = [];
  const rel = `../../${file}`;
  L.push(`// ProjectScore ${version}: tests written without AI from the current answers of the functions of ${file}`);
  L.push('// (characterization). Each test stays only because it catches a deliberate bug (a mutant) in the code.');
  for (const t of targets) { const n = notes.get(testId(t)); if (n) L.push(`//   ${t.name}: ${n}`); }
  L.push('// If a function was changed on purpose, update its table or delete its test. Run: node --test "tests/score-gen/*.test.*"');
  if (mode === 'esm') {
    L.push("import test from 'node:test';");
    L.push("import assert from 'node:assert';");
    L.push(`import * as M from ${JSON.stringify(rel)};`);
  } else {
    L.push("'use strict';");
    L.push("const test = require('node:test');");
    L.push("const assert = require('node:assert');");
    L.push("const path = require('node:path');");
    if (mode === 'cjs') {
      L.push(`const M = require(path.join(__dirname, ${JSON.stringify(rel)}));`);
    } else {
      L.push("const fs = require('node:fs');");
      L.push("const vm = require('node:vm');");
      L.push('// A page script: loaded into an empty window (every page call does nothing), as the probe did.');
      L.push(`const FILE = path.join(__dirname, ${JSON.stringify(rel)});`);
      L.push(...require('./js/pagestub').STUB_SRC.split('\n'));
      L.push('const CTX = pageWindow(vm);');
      L.push("vm.runInContext(fs.readFileSync(FILE, 'utf8'), CTX, { filename: FILE });");
      L.push('const M = new Proxy({}, { get: (_, k) => vm.runInContext(String(k), CTX) });');
    }
  }
  L.push('');
  L.push('// Plain copy: arrays and objects from another realm compare by value.');
  L.push("const plain = (v) => (Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).map((k) => [k, plain(v[k])])) : v);");
  L.push('function call(owner, name, args) {');
  L.push("  try { return ['ok', plain(owner[name](...args))]; } catch (e) { return ['raises', (e && e.name) || typeof e]; }");
  L.push('}');
  for (const t of targets) {
    const self = t.name === '__self__';
    const owner = self ? '{ __self__: M }' : t.owner ? `M.${t.owner}` : 'M';
    L.push('');
    L.push(`test(${JSON.stringify(testName(t))}, () => {`);
    L.push('  const cases = [');
    for (const c of t.cases) L.push(`    [${c.args}, ${c.expect === 'ok' ? `['ok', ${c.value}]` : `['raises', ${JSON.stringify(c.value)}]`}],`);
    L.push('  ];');
    L.push(`  for (const [args, expected] of cases) assert.deepStrictEqual(call(${owner}, ${JSON.stringify(self ? '__self__' : t.prop)}, args), expected, JSON.stringify(args));`);
    L.push('});');
  }
  L.push('');
  return L.join('\n');
}

function files(targets, notes, version) {
  const byFile = new Map();
  for (const t of targets) {
    if (!byFile.has(t.file)) byFile.set(t.file, []);
    byFile.get(t.file).push(t);
  }
  return [...byFile].sort((a, b) => a[0].localeCompare(b[0])).map(([file, list]) => {
    const sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    return { path: testPath(sorted[0]), content: render(file, sorted[0].mode, sorted, notes, version), tests: sorted.map((t) => ({ id: testId(t), target: t })) };
  });
}

// TAP: «ok 1 - name» / «not ok 2 - name» (верхний уровень).
function parseTap(text, file) {
  const out = new Map();
  for (const m of String(text).matchAll(/^(not ok|ok) \d+ - (.+?)(?: # .*)?$/gm)) out.set(`${file}::${m[2].replace(/\\#/g, '#')}`, m[1] === 'ok' ? 'pass' : 'fail');
  return out;
}

async function runTests(ctx, paths) {
  const results = new Map();
  const loadErrors = [];
  let timedOut = false;
  let error = null;
  for (const p of paths) {
    const r = await ctx.run(process.execPath, ['--test', '--test-reporter=tap', '--test-concurrency=1', p], { cwd: ctx.dir, env: ctx.env || profileEnv(ctx.base), timeout: ctx.testTimeout || 30000, signal: ctx.signal });
    if (r.error) { error = r.error; break; }
    if (r.timedOut) timedOut = true;
    const got = parseTap(r.stdout, p);
    if (!got.size && !r.timedOut) loadErrors.push(p);
    for (const [k, v] of got) results.set(k, v);
  }
  return { results, hung: null, loadErrors, error, timedOut };
}

module.exports = { lang: 'js', mutLang: 'js', found, sources, modeOf, probe, files, render, runTests, testId, testPath, parseTap };
