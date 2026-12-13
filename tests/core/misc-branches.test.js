'use strict';
// Мелкие ветви, которые законы покрупнее не задевают: тексты с параметрами на двух языках,
// повтор ключей, отмена долгой оценки, тайм-аут и отмена прогона JS.

const test = require('node:test');
const assert = require('node:assert');
const msg = require('../../src/core/messages');
const { deepScore } = require('../../src/core/deep');
const jr = require('../../src/core/tests/js-run');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, FIXTURES, QUIET } = require('./helpers');
const path = require('path');

test('messages: bilingual params, unknown params stay, unknown rule and note throw, duplicates refused', () => {
  assert.strictEqual(msg.fill('a {x} {y}', { x: { ru: 'р', en: 'e' } }, 'en'), 'a e {y}');
  assert.strictEqual(msg.fill('a {x}', { x: { ru: 'р' } }, 'en'), 'a р', 'missing language falls back to Russian');
  assert.strictEqual(msg.fill('a {x}', null, 'ru'), 'a {x}');
  assert.throws(() => msg.render('no.such.rule', {}));
  assert.throws(() => msg.note('no-such-note'));
  assert.throws(() => msg.register({ checks: { readme: { ru: 'другое', en: 'other' } } }), /duplicate/);
  msg.register({ checks: { readme: msg.CHECKS.readme } });
  msg.register({});
});

test('deep score: an aborted signal skips the runs, no parts - just the quick score', async () => {
  const ac = new AbortController();
  ac.abort();
  const r = await deepScore(path.join(FIXTURES, 'good'), { ...QUIET, signal: ac.signal });
  assert.strictEqual(r.tool, 'ProjectScore');
  const q = await deepScore(path.join(FIXTURES, 'good'), { ...QUIET, parts: {} });
  assert.strictEqual(q.sections.find((s) => s.id === 'tests').runs, undefined);
});

test('JS run: cancelled and timed out unit runs are said; nothing parsed - output kept', async () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node --test' } }), 'tests/a.test.js': "test('a', () => { assert.ok(1); });\n" });
    const ctx = makeContext(d);
    const go = (answer) => jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async () => answer });
    assert.deepStrictEqual((await go({ cancelled: true, stdout: '', stderr: '' })).notes, ['cancelled']);
    const t = await go({ timedOut: true, code: null, stdout: 'garbage', stderr: '' });
    assert.ok(t.notes.includes('timeout'));
    assert.strictEqual(t.ran, false);
    assert.match(t.output, /garbage/);
    const ac = new AbortController();
    ac.abort();
    const a = await jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), signal: ac.signal });
    assert.strictEqual(a.ran, false);
    writeFiles(d, { 'package.json': JSON.stringify({ name: 'x', scripts: { start: 'node .' } }) });
    const n = makeContext(d);
    assert.deepStrictEqual((await jr.analyze(d, { files: n.files, read: (f) => n.read(f) })).notes, ['no-test-script']);
  } finally { rm(d); }
});

test('В10: no test script but node:test tests (tests/ with its own package.json, stub npm script) - node --test runs there itself', async () => {
  const d = tmpDir();
  try {
    const nt = "const test = require('node:test');\nconst assert = require('assert');\ntest('a', () => { assert.ok(1); });\n";
    writeFiles(d, {
      'index.html': '<p>сайт</p>',
      'tests/package.json': JSON.stringify({ name: 'tests', scripts: { test: 'echo "Error: no test specified" && exit 1' }, dependencies: { jsdom: '1' } }),
      'tests/data.test.js': nt, 'tests/node_modules/jsdom/package.json': '{}',
    });
    const calls = [];
    const ok = { code: 0, stdout: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', stderr: '' };
    const ctx = makeContext(d);
    const r = await jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async (cmd, args, o) => { calls.push([cmd, o && o.cwd]); return ok; } });
    assert.ok(r.notes.includes('node-test-direct:tests'), r.notes.join());
    assert.strictEqual(r.ran, true);
    assert.strictEqual(r.summary.total, 1);
    const run = calls.find(([cmd]) => cmd === 'node --test');
    assert.ok(run, 'запущен сам node --test: ' + JSON.stringify(calls));
    assert.ok(/[\\/]tests$/.test(run[1]), 'в папке тестов: ' + run[1]);
    // зависимостей не поставили - честная заметка, а не красный прогон
    require('fs').rmSync(path.join(d, 'tests', 'node_modules'), { recursive: true, force: true });
    const c2 = makeContext(d);
    const r2 = await jr.analyze(d, { files: c2.files, read: (f) => c2.read(f), runAsync: async () => ok });
    assert.ok(r2.notes.includes('no-node-modules:tests'), r2.notes.join());
    assert.ok(!r2.ran);
  } finally { rm(d); }
  // node:test в корне без package.json - node --test в корне; тесты без node:test - по-прежнему «нет скрипта»
  const e = tmpDir();
  try {
    writeFiles(e, { 'a.test.js': "import test from 'node:test';\ntest('x', () => {});\n" });
    const ctx = makeContext(e);
    const calls = [];
    const r = await jr.analyze(e, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async (cmd, args, o) => { calls.push([cmd, o && o.cwd]); return { code: 0, stdout: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', stderr: '' }; } });
    assert.ok(r.notes.includes('node-test-direct:.'), r.notes.join());
    writeFiles(e, { 'a.test.js': "test('x', () => {});\n" });
    const c2 = makeContext(e);
    assert.deepStrictEqual((await jr.analyze(e, { files: c2.files, read: (f) => c2.read(f) })).notes, ['no-test-script']);
  } finally { rm(e); }
});

test('Б7: «install dependencies in a temporary copy» - npm ci without scripts runs in the COPY, the project stays without node_modules', async () => {
  const fsx = require('fs');
  const d = tmpDir();
  try {
    writeFiles(d, {
      'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node --test' }, devDependencies: { 'fast-check': '1' } }),
      'package-lock.json': '{}', 'tests/a.test.js': "const test = require('node:test');\ntest('a', () => {});\n",
    });
    const ok = { code: 0, stdout: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', stderr: '' };
    const ctx = makeContext(d);
    // без кнопки - честная заметка, ничего не ставится и не гоняется
    const calls0 = [];
    const r0 = await jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async (c) => { calls0.push(c); return ok; } });
    assert.ok(r0.notes.includes('no-node-modules:.'), r0.notes.join());
    assert.deepStrictEqual(calls0, []);
    // с кнопкой - сначала npm ci в копии, потом тесты
    const calls = [];
    const r = await jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), deep: { deps: true }, runAsync: async (c, a, o) => {
      calls.push([c, o.cwd]);
      if (/^npm ci/.test(c)) fsx.mkdirSync(path.join(o.cwd, 'node_modules'), { recursive: true });
      return ok;
    } });
    assert.ok(/^npm ci .*--ignore-scripts/.test(calls[0][0]), calls[0][0]);
    assert.notStrictEqual(path.resolve(calls[0][1]), path.resolve(d), 'ставится в копии, не в проекте');
    assert.ok(r.notes.includes('deps-in-copy:.'), r.notes.join());
    assert.strictEqual(r.ran, true);
    assert.ok(!fsx.existsSync(path.join(d, 'node_modules')), 'проект не тронут');
    // без package-lock - npm install, тоже без скриптов; не поставилось - заметка и хвост, тесты не гоняются
    fsx.rmSync(path.join(d, 'package-lock.json'));
    const c2 = makeContext(d);
    const calls2 = [];
    const r2 = await jr.analyze(d, { files: c2.files, read: (f) => c2.read(f), deep: { deps: true }, runAsync: async (c) => { calls2.push(c); return { code: 1, stdout: '', stderr: 'npm ERR! 404' }; } });
    assert.ok(/^npm install .*--ignore-scripts/.test(calls2[0]), calls2[0]);
    assert.strictEqual(calls2.length, 1, 'тесты без зависимостей не гоняются');
    assert.ok(r2.notes.includes('deps-failed:.'), r2.notes.join());
    assert.match(r2.output, /404/);
    // отмена во время установки
    const r3 = await jr.analyze(d, { files: c2.files, read: (f) => c2.read(f), deep: { deps: true }, runAsync: async () => ({ cancelled: true, stdout: '', stderr: '' }) });
    assert.deepStrictEqual(r3.notes, ['cancelled']);
  } finally { rm(d); }
});

test('health: git commands that fail give "not checked", never a crash or a false finding', () => {
  const health = require('../../src/core/analyzers/health');
  const { git } = require('./helpers');
  const d = tmpDir();
  try {
    writeFiles(d, { 'a.txt': 'a' });
    git(d, 'init', '-q');
    const r = health.analyze(d, { memoryRoot: null, run: () => ({ code: 1, stdout: '' }) });
    assert.strictEqual(r.health.findings.length, 0);
    assert.ok(r.health.checks.every((c) => c.status === 'skip' || c.status === 'na'), JSON.stringify(r.health.checks.map((c) => c.status)));
    const odd = health.analyze(d, { memoryRoot: null, run: (cmd, args) => (args[0] === 'cat-file' ? { code: 1, stdout: '' } : args[0] === 'rev-list' ? { code: 0, stdout: 'x\n' } : args[0] === 'worktree' ? { code: 0, stdout: 'worktree /main\n\nworktree /gone\nHEAD abc\nprunable gitdir file points to non-existent location\n' } : { code: 1, stdout: '' }) });
    assert.strictEqual(odd.health.checks.find((c) => c.id === 'bigFiles').status, 'skip');
    assert.strictEqual(odd.health.findings.find((f) => f.rule === 'health.worktrees').params.list, 'gone');
  } finally { rm(d); }
});

test('parsers: sparse coverage.py json, packages with broken json, TAP and Jest variants, istanbul without maps', () => {
  const py = require('../../src/core/tests/python');
  const files = py.parseCoverageJson({ files: {
    'pkg/a.py': { summary: { num_statements: 3 } },
    'pkg/b.py': { summary: { num_statements: 2, covered_lines: 2, num_branches: 2, covered_branches: 1 }, missing_lines: [], missing_branches: [[4, 5]], executed_lines: [1, 4] },
    'tests/test_x.py': { summary: { num_statements: 5 } },
    'conftest.py': { summary: { num_statements: 1 } },
    'pkg/empty.py': { summary: {} },
  } }, () => null);
  assert.deepStrictEqual(files.map((f) => f.file), ['pkg/a.py', 'pkg/b.py']);
  assert.deepStrictEqual(files[0].lines, { covered: 0, total: 3 });
  assert.deepStrictEqual(files[1].partial, [4]);
  assert.deepStrictEqual(py.parseCoverageJson(null, () => null), []);
  const jr = require('../../src/core/tests/js-run');
  const read = (f) => ({ 'package.json': '{broken', 'a/package.json': '{"name":"a"}', 'node_modules/x/package.json': '{}', 'a/b/c/package.json': '{}' }[f]);
  assert.deepStrictEqual(jr.packages(['package.json', 'a/package.json', 'node_modules/x/package.json', 'a/b/c/package.json'], read).map((p) => [p.dir, p.deps.length]), [['a', 0]]);
  assert.deepStrictEqual(jr.parseOutput('# tests 4\n# pass 3\n# fail 0\n# skipped 0\n# todo 1\n').summary, { total: 4, passed: 3, failed: 0, skipped: 1, time: 0 });
  assert.deepStrictEqual(jr.parseOutput('Tests:       2 skipped, 1 todo, 5 passed, 8 total').summary, { total: 8, passed: 5, failed: 0, skipped: 3, time: 0 });
  assert.deepStrictEqual(jr.parseOutput('  2 failed\n').summary, { total: 2, passed: 0, failed: 2, skipped: 0, time: 0 });
  const root = path.resolve('/p');
  const ist = jr.parseIstanbul({
    a: { path: path.join(root, 'src', 'x.js'), statementMap: { 0: { start: { line: 1 } } }, s: { 0: 1 }, branchMap: { 0: { locations: [{ start: { line: 1 } }] } }, b: {} },
    b: { path: path.join(root, 'src', 'empty.js'), statementMap: {}, s: {} },
    c: { path: path.join(root, 'tests', 't.js'), statementMap: { 0: { start: { line: 1 } } }, s: { 0: 1 } },
    d: { path: path.resolve('/elsewhere/z.js'), statementMap: { 0: { start: { line: 1 } } }, s: { 0: 1 } },
  }, root, () => null);
  assert.deepStrictEqual(ist.map((f) => [f.file, f.branches.total]), [['src/x.js', 0]]);
  assert.deepStrictEqual(jr.parseIstanbul(null, root, () => null), []);
});
