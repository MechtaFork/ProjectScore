'use strict';
// Законы прогона тестов JS (node --test под c8) и разбора отчётов C# (TRX, Cobertura).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fc = require('fast-check');
const jr = require('../../src/core/tests/js-run');
const cr = require('../../src/core/tests/csharp-run');
const testsSection = require('../../src/core/analyzers/tests');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, treeHash, QUIET } = require('./helpers');

const LIB = [
  "'use strict';",
  'function clamp(x, lo, hi) {',
  '  if (x < lo) return lo;',
  '  if (x > hi) {',
  '    return hi;',
  '  }',
  '  return x;',
  '}',
  'module.exports = { clamp };',
  '',
].join('\n');

function jsProject(extra = {}) {
  const d = tmpDir('ps-js-');
  writeFiles(d, Object.assign({
    'package.json': JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { test: 'node --test', 'test:app': 'playwright test --config=playwright.app.config.js' } }),
    'src/core/lib.js': LIB,
    'tests/lib.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\nconst { clamp } = require('../src/core/lib');\n\ntest('low', () => { assert.strictEqual(clamp(-1, 0, 9), 0); });\ntest('mid', () => { assert.strictEqual(clamp(5, 0, 9), 5); });\n",
  }, extra));
  return d;
}

async function runJs(d, deep = {}) {
  const ctx = makeContext(d);
  return jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), deep });
}

test('plan: unit, page and Electron scripts are told apart', () => {
  assert.deepStrictEqual(jr.plan({ scripts: { test: 'node --test', 'test:app': 'playwright test --config=playwright.app.config.js' } }), { unit: 'test', web: null, app: 'test:app' });
  assert.deepStrictEqual(jr.plan({ scripts: { test: 'playwright test', 'test:unit': 'node --test x' } }), { unit: 'test:unit', web: 'test', app: null });
  assert.deepStrictEqual(jr.plan({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }), { unit: null, web: null, app: null });
  assert.deepStrictEqual(jr.plan({ scripts: { 'test:e2e': 'electron-mocha' } }), { unit: null, web: null, app: 'test:e2e' });
});

test('output of node --test, Playwright, Jest and Mocha is read', () => {
  const node = jr.parseOutput('✔ a (12.5ms)\n✖ b (7000ms)\nℹ tests 3\nℹ pass 1\nℹ fail 1\nℹ skipped 1\nℹ duration_ms 7100\n✖ failing tests:\n✖ b (7000ms)\n');
  assert.deepStrictEqual(node.summary, { total: 3, passed: 1, failed: 1, skipped: 1, time: 7.1 });
  assert.deepStrictEqual(node.tests.map((t) => [t.name, t.status]), [['a', 'passed'], ['b', 'failed']]);
  const pw = jr.parseOutput('  1) tests\\a.spec.js:3:1 › opens the page\n  1 failed\n  1 flaky\n  10 passed (20s)\n');
  assert.deepStrictEqual(pw.summary, { total: 12, passed: 11, failed: 1, skipped: 0, time: 0 });
  assert.strictEqual(pw.tests[0].name, 'opens the page');
  assert.deepStrictEqual(jr.parseOutput('Tests:       1 failed, 10 passed, 11 total').summary, { total: 11, passed: 10, failed: 1, skipped: 0, time: 0 });
  assert.deepStrictEqual(jr.parseOutput('  4 passing (1s)\n  1 failing\n  2 pending').summary, { total: 7, passed: 4, failed: 1, skipped: 2, time: 0 });
  assert.strictEqual(jr.parseOutput('crash').summary, null);
});

test('law: istanbul coverage - covered + missing lines = all statement lines, branches add up', () => {
  fc.assert(fc.property(fc.array(fc.nat({ max: 3 }), { minLength: 1, maxLength: 20 }), fc.array(fc.tuple(fc.nat({ max: 2 }), fc.nat({ max: 2 })), { maxLength: 8 }), (hits, brs) => {
    const statementMap = {};
    const s = {};
    hits.forEach((h, i) => { statementMap[i] = { start: { line: i + 1 } }; s[i] = h; });
    const branchMap = {};
    const b = {};
    brs.forEach((pair, i) => { branchMap[i] = { loc: { start: { line: 1 + (i % hits.length) } } }; b[i] = pair; });
    const root = path.resolve('/proj');
    const [f] = jr.parseIstanbul({ x: { path: path.join(root, 'src', 'a.js'), statementMap, s, branchMap, b } }, root, () => '');
    assert.strictEqual(f.lines.total, hits.length);
    assert.strictEqual(f.covered.length + f.missing.length, hits.length);
    assert.strictEqual(f.branches.total, brs.length * 2);
    assert.strictEqual(f.branches.covered, brs.flat().filter((c) => c > 0).length);
    for (const n of f.partial) assert.ok(f.covered.includes(n), 'a partial line was executed');
  }), { numRuns: 120, seed: 5 });
});

test('Playwright runs only with the pointer lock stubbed and a headless config', () => {
  const files = { 'tests/a.spec.js': "Element.prototype.requestPointerLock = () => {};\n", 'playwright.config.js': 'headless: true' };
  const read = (f) => files[f];
  assert.strictEqual(jr.stubsPointerLock(Object.keys(files), read, ''), true);
  assert.strictEqual(jr.headlessConfig(Object.keys(files), read, ''), true);
  files['playwright.config.js'] = 'use: { headless: false }';
  assert.strictEqual(jr.headlessConfig(Object.keys(files), read, ''), false);
  assert.strictEqual(jr.stubsPointerLock(['tests/b.spec.js'], () => 'nothing', ''), false);
});

test('JS run: node --test under c8 - summary, branch coverage with partial lines, read only, Electron never run', async () => {
  const d = jsProject();
  try {
    const before = treeHash(d);
    const r = await runJs(d);
    assert.strictEqual(treeHash(d), before);
    assert.ok(r.ran, r.output);
    assert.deepStrictEqual({ t: r.summary.total, f: r.summary.failed }, { t: 2, f: 0 });
    const lib = r.files.find((f) => f.file === 'src/core/lib.js');
    assert.ok(lib, JSON.stringify(r.files));
    assert.ok(lib.missing.includes(5), 'return hi never ran');
    assert.ok(lib.partial.includes(4), 'if (x > hi) is partial');
    assert.ok(r.coverage.core.branches > 0 && r.coverage.core.branches < 100);
    assert.strictEqual(r.electron, 'never');
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { js: r } });
    assert.ok(sec.findings.some((f) => f.rule === 'tests.coverCore'));
    assert.strictEqual(sec.checks.find((c) => c.id === 'testsGreen').status, 'ok');
  } finally { rm(d); }
});

test('JS run: a failing test is red with its name; Playwright without a stub is blocked', async () => {
  const d = jsProject({
    'tests/red.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\ntest('broken', () => { assert.strictEqual(1, 2); });\n",
    'package.json': JSON.stringify({ name: 'demo', scripts: { 'test:unit': 'node --test', test: 'playwright test' } }),
    'web/page.spec.js': "test('x', async () => { expect(1).toBe(1); });\n",
  });
  try {
    const r = await runJs(d, { full: true });
    assert.strictEqual(r.summary.failed, 1);
    assert.strictEqual(r.playwright, 'blocked');
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { js: r } });
    assert.match(sec.findings.find((f) => f.rule === 'tests.red').params.list, /broken/);
    assert.ok(sec.checks.some((c) => c.note && c.note.en.includes('could grab the mouse')));
  } finally { rm(d); }
});

test('C#: TRX totals and failed tests, Cobertura branches from condition-coverage', () => {
  const trx = '<TestRun><Results><UnitTestResult testName="A.ok" outcome="Passed" duration="00:00:00.5"/><UnitTestResult testName="A.slow" outcome="Failed" duration="00:00:06.25"/></Results><ResultSummary><Counters total="3" executed="2" passed="1" failed="1" error="0"/></ResultSummary></TestRun>';
  const t = cr.parseTrx(trx);
  assert.deepStrictEqual(t.summary, { total: 3, passed: 1, failed: 1, skipped: 1, time: 6.75 });
  assert.deepStrictEqual(t.tests.map((x) => [x.name, x.status]), [['A.ok', 'passed'], ['A.slow', 'failed']]);
  assert.strictEqual(cr.parseTrx('<x/>').summary, null);
  const root = path.resolve('/proj');
  const cob = `<coverage><packages><package><classes>
    <class name="Calc" filename="${path.join(root, 'src', 'Core', 'Calc.cs')}"><lines>
      <line number="10" hits="3" branch="True" condition-coverage="50% (1/2)"/>
      <line number="11" hits="0"/>
      <line number="12" hits="2"/>
    </lines></class>
    <class name="Calc+Inner" filename="${path.join(root, 'src', 'Core', 'Calc.cs')}"><lines><line number="10" hits="1" branch="True" condition-coverage="50% (1/2)"/></lines></class>
    <class name="T" filename="${path.join(root, 'tests', 'X.cs')}"><lines><line number="1" hits="1"/></lines></class>
  </classes></package></packages></coverage>`;
  const [f, ...rest] = cr.parseCobertura(cob, root, () => '');
  assert.strictEqual(rest.length, 0, 'test files are not coverage targets');
  assert.strictEqual(f.file, 'src/Core/Calc.cs');
  assert.deepStrictEqual(f.branches, { covered: 1, total: 2 }, 'a line repeated in a nested class is counted once');
  assert.deepStrictEqual(f.missing, [11]);
  assert.deepStrictEqual(f.partial, [10]);
  assert.ok(f.core);
});

test('C#: what to run - the solution first, else the test project', () => {
  assert.strictEqual(cr.target(['App.sln', 'tests/A.Tests/A.Tests.csproj']), 'App.sln');
  assert.strictEqual(cr.target(['src/App/App.csproj', 'tests/A.Tests/A.Tests.csproj']), 'tests/A.Tests/A.Tests.csproj');
  assert.strictEqual(cr.target(['src/App/App.csproj']), null);
});

test('JS: missing packages - from output and from an absent node_modules; blamed on the environment', async () => {
  assert.deepStrictEqual(jr.missingModules("Error: Cannot find module 'fast-check'\nCannot find module '@playwright/test/lib/x'\nCannot find module './local'"), ['@playwright/test', 'fast-check']);
  const d = jsProject({ 'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'node --test' }, devDependencies: { 'fast-check': '^3' } }) });
  try {
    const r = await runJs(d);
    assert.deepStrictEqual(r.missing, ['node_modules (.: npm ci)']);
    assert.ok(!r.ran);
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { js: r } });
    assert.ok(sec.findings.some((f) => f.rule === 'tests.env' && f.params.env === 'Node'));
    assert.ok(!sec.findings.some((f) => f.rule === 'tests.red'));
  } finally { rm(d); }
});

test('tests section: page tests ran, waiting for the full run, flaky Playwright', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'tests/a.test.js': "test('a', () => { assert.ok(1); });\n" });
    const base = { lang: 'js', found: true, ran: true, summary: { failed: 0 }, tests: [], electron: null };
    const st = (r) => testsSection.analyze(d, { ...QUIET, testRuns: { js: r } });
    let s = st(Object.assign({}, base, { packages: [{ web: 'test', ran: ['test:unit', 'test'] }], flakyCount: 2 }));
    assert.strictEqual(s.checks.find((c) => c.id === 'webTests').status, 'ok');
    assert.ok(s.findings.some((f) => f.rule === 'tests.flaky' && f.params.count === 2));
    s = st(Object.assign({}, base, { packages: [{ web: 'test (full)', ran: ['test:unit'] }] }));
    assert.strictEqual(s.checks.find((c) => c.id === 'webTests').note.en, 'tick "full run"');
    s = st(Object.assign({}, base, { packages: [{ web: 'test', ran: [] }], electron: 'never' }));
    assert.strictEqual(s.checks.find((c) => c.id === 'appTests').status, 'skip');
  } finally { rm(d); }
});

// Подменённый запуск: dotnet пишет TRX и Cobertura туда, куда ему сказали.
function fakeDotnet({ trx, cobertura, error, cancelled, stdout = '' }) {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (error) return { code: null, error, stdout: '', stderr: '' };
    if (cancelled) return { code: null, cancelled: true, stdout: '', stderr: '' };
    const dir = args[args.indexOf('--results-directory') + 1];
    const fs = require('fs');
    if (trx) { fs.mkdirSync(path.join(dir, 'a'), { recursive: true }); fs.writeFileSync(path.join(dir, 'a', 't.trx'), trx); }
    if (cobertura) { fs.mkdirSync(path.join(dir, 'g'), { recursive: true }); fs.writeFileSync(path.join(dir, 'g', 'coverage.cobertura.xml'), cobertura(dir)); }
    return { code: 0, stdout, stderr: '' };
  };
  run.calls = calls;
  return run;
}

function csProject(coverlet) {
  const d = tmpDir('ps-cs-');
  writeFiles(d, {
    'App.sln': '',
    'src/Core/Calc.cs': 'namespace App { public static class Calc { public static int Two() => 2; } }\n',
    'tests/App.Tests/App.Tests.csproj': `<Project><ItemGroup>${coverlet ? '<PackageReference Include="coverlet.collector" Version="6.0.2" />' : ''}</ItemGroup></Project>`,
    'tests/App.Tests/CalcTests.cs': 'public class CalcTests {\n    [Fact]\n    public void two() { Assert.Equal(2, App.Calc.Two()); }\n}\n',
  });
  return d;
}

async function runCs(d, runAsync) {
  const ctx = makeContext(d);
  return cr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync });
}

test('C# run: with coverlet - totals and coverage; without - "not measured"; no dotnet; build failed; cancelled', async () => {
  const trx = '<TestRun><Results><UnitTestResult testName="CalcTests.two" outcome="Passed" duration="00:00:00.1"/></Results><Counters total="1" passed="1" failed="0"/></TestRun>';
  let d = csProject(true);
  try {
    const run = fakeDotnet({ trx, cobertura: (dir) => `<coverage><class filename="${path.join(path.dirname(dir), path.basename(d), 'src', 'Core', 'Calc.cs').split(path.sep).join('/')}"><lines><line number="1" hits="1"/></lines></class></coverage>` });
    const r = await runCs(d, run);
    assert.ok(run.calls[0].includes('--collect:XPlat Code Coverage'));
    assert.ok(run.calls[0].startsWith('dotnet test App.sln'));
    assert.deepStrictEqual(r.summary, { total: 1, passed: 1, failed: 0, skipped: 0, time: 0.1 });
    assert.strictEqual(r.coverage.all.lines, 100);
  } finally { rm(d); }
  d = csProject(false);
  try {
    let r = await runCs(d, fakeDotnet({ trx }));
    assert.deepStrictEqual(r.notes, ['no-coverage']);
    r = await runCs(d, fakeDotnet({ error: 'ENOENT' }));
    assert.deepStrictEqual(r.notes, ['no-dotnet']);
    r = await runCs(d, fakeDotnet({ stdout: 'Calc.cs(1,1): error CS1002: ; expected' }));
    assert.ok(!r.ran && r.notes.includes('build-failed'));
    r = await runCs(d, fakeDotnet({ cancelled: true }));
    assert.deepStrictEqual(r.notes, ['cancelled']);
  } finally { rm(d); }
});

test('JS run: page tests run only in the full run when safe; mutate.js result is read', async () => {
  const d = jsProject({
    'package.json': JSON.stringify({ name: 'demo', scripts: { 'test:unit': 'node --test', 'test:web': 'playwright test' } }),
    'tests/page.spec.js': "Element.prototype.requestPointerLock = () => {};\ntest('p', async () => { expect(1).toBe(1); });\n",
    'tools/mutate.js': "console.log('mutants caught: 5 of 6');\n",
  });
  try {
    const real = require('../../src/core/run').runAsync;
    const seen = [];
    const run = async (cmd, args, o) => {
      seen.push(cmd);
      if (/test:web/.test(cmd)) return { code: 0, stdout: '  3 passed (2s)\n  1 flaky\n', stderr: '' };
      return real(cmd, args, o);
    };
    const ctx = makeContext(d);
    const r = await jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), deep: { full: true, mutants: true }, runAsync: run });
    assert.ok(seen.some((c) => /test:web/.test(c)), 'page tests ran');
    assert.strictEqual(r.summary.total, 6, '2 unit + 4 page');
    assert.strictEqual(r.flakyCount, 1);
    assert.deepStrictEqual({ c: r.mutants.caught, t: r.mutants.total }, { c: 5, t: 6 });
  } finally { rm(d); }
});

test('JS parsers: package without scripts and name, Mocha without failing, istanbul without branch maps or counts', () => {
  const pk = jr.packages(['package.json'], () => '{}');
  assert.deepStrictEqual(pk.map((p) => [p.dir, p.name, Object.keys(p.scripts).length, p.deps.length]), [['', 'package.json', 0, 0]]);
  assert.deepStrictEqual(jr.parseOutput('  3 passing (2s)').summary, { total: 3, passed: 3, failed: 0, skipped: 0, time: 0 });
  const root = path.resolve('/p');
  const [f] = jr.parseIstanbul({ x: { statementMap: { 0: { start: { line: 2 } } }, branchMap: { 0: {} } } }, root, () => '');
  assert.strictEqual(f, undefined, 'no path - outside the project');
  const [g] = jr.parseIstanbul({ [path.join(root, 'src', 'a.js')]: { statementMap: { 0: { start: { line: 2 } } }, branchMap: { 0: {} } } }, root, () => '');
  assert.deepStrictEqual([g.lines.total, g.lines.covered, g.branches.total], [1, 0, 0]);
});
