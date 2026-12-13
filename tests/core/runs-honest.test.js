'use strict';
// Честный итог прогонов (ревью 30.10): А1 - сбой отчёта покрытия всегда даёт заметку; А2 - итог строки
// языка = итог её языка, а не всего проекта; А3 - 0 тестов никогда не «зелёные», .venv без pytest -
// понятная заметка, unittest discover -s tests; Б1-Б3, Б6, Б7 - причины «не запустились».
// Поддельные проекты-образцы во временной папке, не настоящие проекты Алексея.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const fc = require('fast-check');
const py = require('../../src/core/tests/python');
const jsRun = require('../../src/core/tests/js-run');
const modsRun = require('../../src/core/tests/mods-run');
const common = require('../../src/core/tests/common');
const notes = require('../../src/core/tests/notes');
const runall = require('../../src/core/runall');
const repo = require('../../src/core/repo');
const testsSection = require('../../src/core/analyzers/tests');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, git, treeHash, QUIET } = require('./helpers');

const PY = process.platform === 'win32' ? 'python' : 'python3';
const HAVE_PY = spawnSync(PY, ['-c', 'import pytest, coverage'], { windowsHide: true }).status === 0;
const skip = HAVE_PY ? false : 'no python with pytest and coverage';

// Случайный результат прогона одного языка.
const runArb = fc.record({
  lang: fc.constantFrom('python', 'js', 'csharp', 'mods'),
  found: fc.constant(true),
  ran: fc.boolean(),
  summary: fc.option(fc.record({ total: fc.nat(6), passed: fc.nat(6), failed: fc.nat(3), skipped: fc.nat(2), time: fc.nat(100) }), { nil: null }),
  notes: fc.subarray(['timeout:15', 'no-coverage', 'game-missing', 'no-node-modules:.', 'exit 1', 'venv-no-pytest:.venv']),
  tests: fc.constant([]),
});

test('law: 0 tests are never green - row, project, tests section (random runs, seed)', () => {
  fc.assert(fc.property(fc.array(runArb, { minLength: 1, maxLength: 4 }), (runs) => {
    const rows = runs.map((r) => runall.describe(JSON.parse(JSON.stringify(r))));
    for (let i = 0; i < runs.length; i++) {
      const s = runs[i].summary;
      if (s && s.total === 0) {
        assert.notStrictEqual(rows[i].verdict, 'green');
        assert.ok(rows[i].notes.includes('no-tests-collected'));
      }
      if (rows[i].verdict === 'green') assert.ok(s && s.total > 0 && s.failed === 0 && !runs[i].notes.includes('game-missing'));
    }
    if (rows.every((r) => r.verdict !== 'green')) assert.notStrictEqual(runall.verdict(rows), 'зелёные');
    // Раздел «Тесты»: ни один прогон с 0 тестов не даёт «Тесты зелёные».
    const zeroOnly = runs.map((r) => Object.assign({}, r, { summary: { total: 0, passed: 0, failed: 0, skipped: 0, time: 0 }, ran: true, notes: [] }));
    const sec = testsSection.analyze(tmpRoot, { ...QUIET, testRuns: Object.fromEntries(zeroOnly.map((r, i) => [`r${i}`, r])) });
    assert.notStrictEqual(sec.checks.find((c) => c.id === 'testsGreen').status, 'ok');
    return true;
  }), { seed: 3010, numRuns: 300 });
});

test('law: the verdict of a language row is the verdict of that language alone (random projects, seed)', () => {
  fc.assert(fc.property(fc.array(runArb, { minLength: 1, maxLength: 4 }), (runs) => {
    const rows = runs.map((r) => runall.describe(JSON.parse(JSON.stringify(r))));
    const alone = runs.map((r) => runall.describe(JSON.parse(JSON.stringify(r))).verdict);
    const res = { started: new Date(2026, 9, 30, 12, 0).toISOString(), total: 1, finished: true, projects: [{ title: 'P', rel: 'X/P', runs: rows, verdict: runall.verdict(rows) }] };
    const table = runall.markdown(res).split('\n').filter((l) => l.startsWith('| P |'));
    assert.strictEqual(table.length, rows.length);
    table.forEach((l, i) => assert.ok(l.startsWith(`| P | ${runall.VERDICT[alone[i]]} | ${rows[i].lang} |`), l));
    return true;
  }), { seed: 3011, numRuns: 300 });
});

const tmpRoot = tmpDir('ps-honest-');
test.after(() => rm(tmpRoot));

test('report of all projects: green C# stays green next to JS without node_modules; reasons and output kept; languages counted', () => {
  const cs = runall.describe({ lang: 'csharp', found: true, ran: true, summary: { total: 1144, passed: 1144, failed: 0, skipped: 0, time: 17 }, tests: [], notes: [] });
  const jsr = runall.describe({ lang: 'js', found: true, ran: false, summary: null, notes: ['no-node-modules:paint-pro-electron'], missing: ['node_modules (paint-pro-electron: npm ci)'], output: 'x' });
  const zero = runall.describe({ lang: 'python', found: true, ran: true, summary: { total: 0, passed: 0, failed: 0, skipped: 0, time: 0 }, notes: ['venv-no-pytest:.venv'], tests: [] });
  const game = runall.describe({ lang: 'mods', found: true, ran: false, summary: null, notes: ['game-missing'] });
  assert.strictEqual(cs.verdict, 'green');
  assert.strictEqual(jsr.verdict, 'not-run');
  assert.match(jsr.why, /npm ci/);
  assert.doesNotMatch(jsr.why, /нет модулей/, 'node_modules is said once, as a note');
  assert.strictEqual(zero.verdict, 'none');
  assert.match(zero.why, /не найдены раннером/);
  assert.match(zero.why, /нет pytest/);
  assert.strictEqual(game.verdict, 'game-missing');
  assert.strictEqual(runall.verdict([cs, game]), 'игра не установлена');
  const res = { started: new Date(2026, 9, 30, 9, 5).toISOString(), total: 2, finished: true, projects: [
    { title: 'Paint', rel: 'Apps/Paint', runs: [cs, jsr], verdict: runall.verdict([cs, jsr]) },
    { title: 'Tennis', rel: 'AiGames/TennisAi', runs: [], note: notes.noteText('work-in-branch:dev'), verdict: runall.verdict([]) },
  ] };
  const md = runall.markdown(res);
  assert.match(md, /\| Paint \| зелёные \| C# \| 1144 \|/);
  assert.match(md, /\| Paint \| НЕ ЗАПУСТИЛИСЬ \| JS \|/);
  assert.match(md, /Языков \(строк\): 2; зелёных: 1; красных: 0; не запустились: 1/);
  assert.match(md, /Playwright\) и окон Electron не запускаются/);
  assert.match(md, /работа в ветке dev/);
  assert.match(md, /```text\nx\n```/);
  assert.strictEqual(runall.describe({ found: false }), null);
  assert.strictEqual(runall.verdict([]), 'тестов нет');
});

test('notes: every code has ru and en text; parameters filled; unknown kept as is', () => {
  for (const [k, t] of Object.entries(notes.TEXT)) assert.ok(t.ru && t.en, k);
  assert.strictEqual(notes.noteText('timeout:180', 'en'), 'timeout 180 min');
  assert.strictEqual(notes.noteText('exit 3'), 'код выхода 3');
  assert.strictEqual(notes.noteText('something-new'), 'something-new');
  assert.strictEqual(notes.explain(null), '');
  assert.strictEqual(notes.settle(null), null);
  assert.deepStrictEqual(notes.settle({ found: true, summary: null }).notes, []);
  assert.strictEqual(notes.runVerdict({ found: false }), 'none');
});

test('timeout from the CI of the project or from settings; mutate scripts by any usual name', () => {
  const read = (f) => ({ '.gitea/workflows/ci.yml': 'jobs:\n  t:\n    timeout-minutes: 180\n', '.github/workflows/x.yml': '    timeout-minutes: 20\n' })[f];
  assert.strictEqual(common.ciTimeout(['.gitea/workflows/ci.yml', '.github/workflows/x.yml'], read), 270 * 60000);
  assert.strictEqual(common.ciTimeout([], read), common.DEFAULT_TIMEOUT);
  assert.strictEqual(common.ciTimeout([], read, 300), 300 * 60000);
  assert.strictEqual(common.ciTimeout([], read, 5), common.DEFAULT_TIMEOUT, 'never below the default');
  assert.strictEqual(common.mutateScript(['tools/mutation_check.py', 'game/a.py']), 'tools/mutation_check.py');
  assert.strictEqual(common.mutateScript(['tests/web/compiler-mutate.js', 'tests/web/x.spec.js']), 'tests/web/compiler-mutate.js');
  assert.strictEqual(common.mutateScript(['tests/test_mutate.py', 'node_modules/a/mutate.js']), null);
  assert.strictEqual(common.mutateScript(['tools/mutate.js'], 'py'), null);
  assert.ok(testsSection.staticFacts({ own: () => ['tools/mutation_check.py'], read: () => '' }).mutate);
});

// Подменённый Python: coverage json падает - заметка; пишет файл данных покрытия, как настоящий.
function fakePy(answers) {
  return async (exe, args) => {
    const line = args.join(' ');
    const data = args.find((a) => String(a).startsWith('--data-file='));
    if (/coverage run/.test(line) && data) fs.writeFileSync(data.slice('--data-file='.length), 'x');
    for (const [re, out] of answers) if (re.test(line)) return typeof out === 'function' ? out(args) : out;
    return { code: 0, stdout: '', stderr: '' };
  };
}

test('law: a failed coverage report always leaves a note (random failures, seed)', async () => {
  const d = tmpDir('ps-honest-cov-');
  try {
    writeFiles(d, { 'tests/test_a.py': 'import unittest\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertTrue(True)\n' });
    const ctx = makeContext(d);
    const cases = fc.sample(fc.record({ code: fc.integer({ min: 1, max: 3 }), stderr: fc.constantFrom('', "No source for code: 'x\\pyscript'.", 'boom'), stdout: fc.constantFrom('', 'Wrote JSON report') }), { seed: 3012, numRuns: 12 });
    for (const c of cases) {
      const r = await py.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), python: { exe: 'py', own: false, venv: null },
        runAsync: fakePy([[/find_spec/, { code: 0, stdout: 'pytest\ncoverage\n' }], [/coverage json/, c], [/-m pytest/, { code: 0, stdout: '', stderr: 'Ran 1 test in 0.1s\n\nOK' }]]) });
      const note = r.notes.find((n) => n.startsWith('coverage-report-failed:'));
      assert.ok(note, JSON.stringify(c));
      assert.ok(!r.coverage);
    }
    // -i у coverage json - закон на команду.
    let seen = null;
    await py.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), python: { exe: 'py', own: false, venv: null },
      runAsync: fakePy([[/find_spec/, { code: 0, stdout: 'pytest\ncoverage\n' }], [/coverage json/, (a) => { seen = a; return { code: 0, stdout: '', stderr: '' }; }], [/-m pytest/, { code: 0, stdout: '', stderr: 'Ran 1 test in 0.1s\n\nOK' }]]) });
    assert.ok(seen && seen.includes('-i'), 'coverage json --ignore-errors');
    assert.strictEqual(py.firstError(''), '');
  } finally { rm(d); }
});

test('python without pytest in its own .venv: a clear note; pytest functions are not run blindly; unittest discover -s tests', async () => {
  const d = tmpDir('ps-honest-venv-');
  try {
    writeFiles(d, { 'tests/test_a.py': 'def test_a():\n    assert True\n' });
    const ctx = makeContext(d);
    const go = (answers) => py.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), python: { exe: 'py', own: true, venv: '.venv' }, runAsync: fakePy(answers) });
    const r = await go([[/find_spec/, { code: 0, stdout: '\n\n' }]]);
    assert.ok(r.notes.includes('venv-no-pytest:.venv'));
    assert.ok(r.notes.includes('pytest-style'));
    assert.notStrictEqual(r.ran, true);
    assert.match(notes.explain(r.notes), /в окружении проекта \.venv нет pytest/);
    assert.deepStrictEqual(py.unittestArgs(['tests/test_a.py'], ['tests/test_a.py']), ['-s', 'tests']);
    assert.deepStrictEqual(py.unittestArgs(['tests/test_a.py'], ['tests/__init__.py', 'tests/test_a.py']), ['-s', 'tests', '-t', '.']);
    assert.deepStrictEqual(py.unittestArgs(['a_test.py', 'x/b_test.py'], []), ['-p', '*_test.py']);
    // 0 тестов от unittest - не зелёные.
    writeFiles(d, { 'tests/test_a.py': 'import unittest\n\n\nclass T(unittest.TestCase):\n    pass\n' });
    const ctx2 = makeContext(d);
    let args = null;
    const z = await py.analyze(d, { files: ctx2.files, read: (f) => ctx2.read(f), python: { exe: 'py', own: true, venv: '.venv' },
      runAsync: fakePy([[/find_spec/, { code: 0, stdout: '\n\n' }], [/unittest/, (a) => { args = a; return { code: 5, stdout: '', stderr: 'Ran 0 tests in 0.0s\n\nNO TESTS RAN' }; }]]) });
    assert.ok(args.join(' ').includes('discover -s tests'));
    assert.strictEqual(z.ran, false);
    assert.ok(z.notes.includes('no-tests-collected'));
  } finally { rm(d); }
});

test('real sample: .venv without pytest, unittest tests in tests/ without __init__.py are found and run', { skip }, async () => {
  const d = tmpDir('ps-honest-real-');
  try {
    writeFiles(d, {
      'calc.py': 'def add(a, b):\n    return a + b\n',
      'tests/test_calc.py': 'import unittest\nfrom calc import add\n\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 2), 4)\n\n    def test_add2(self):\n        self.assertEqual(add(1, 2), 3)\n',
    });
    const v = spawnSync(PY, ['-m', 'venv', '--without-pip', path.join(d, '.venv')], { windowsHide: true, timeout: 120000 });
    assert.strictEqual(v.status, 0, String(v.stderr));
    const ctx = makeContext(d);
    const files = ctx.files.filter((f) => !f.startsWith('.venv/'));
    const r = await py.analyze(d, { files, read: (f) => ctx.read(f), deep: {} });
    assert.strictEqual(r.python, '.venv');
    assert.ok(r.notes.includes('venv-no-pytest:.venv'));
    assert.strictEqual(r.runner, 'unittest');
    assert.strictEqual(r.summary.total, 2, JSON.stringify(r));
    assert.strictEqual(r.ran, true);
    assert.strictEqual(runall.describe(Object.assign({ lang: 'python' }, r)).verdict, 'green');
  } finally { rm(d); }
});

test('real sample: JS without node_modules - a clear npm ci note; a path with electron/ is not an Electron window test', async () => {
  const d = tmpDir('ps-honest-js-');
  try {
    writeFiles(d, {
      'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node --test electron/shell.test.js' }, devDependencies: { 'left-pad': '1.0.0' } }),
      'electron/shell.test.js': "const t = require('node:test');\nconst a = require('node:assert');\nt('x', () => a.ok(true));\n",
    });
    const ctx = makeContext(d);
    const r = await jsRun.analyze(d, { files: ctx.files, read: (f) => ctx.read(f) });
    assert.ok(r.notes.includes('no-node-modules:.'));
    assert.notStrictEqual(r.electron, 'never');
    assert.match(notes.explain(r.notes), /npm ci/);
    assert.deepStrictEqual(jsRun.plan({ scripts: { test: 'node --test electron/shell.test.js electron/window-state.test.js' } }), { unit: 'test', web: null, app: null });
    assert.strictEqual(jsRun.plan({ scripts: { test: 'electron .' } }).app, 'test');
    assert.strictEqual(jsRun.plan({ scripts: { 'test:app': 'playwright test -c app.config.js' } }).app, 'test:app');
    assert.strictEqual(jsRun.withoutPaths('node --test electron\\a.test.js x.mjs'), 'node --test');
    // Только тесты окон - заметка с причиной, а не пустая строка.
    writeFiles(d, { 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'electron-mocha' } }) });
    const ctx2 = makeContext(d);
    const e = await jsRun.analyze(d, { files: ctx2.files, read: (f) => ctx2.read(f) });
    assert.ok(e.notes.includes('electron-never'));
  } finally { rm(d); }
});

test('real sample: a mod without its game - "game not installed", the build is not run, not red', async () => {
  const d = tmpDir('ps-honest-mod-');
  try {
    writeFiles(d, { 'tools/build_mods.py': 'DEFAULT_GAME = r"C:\\nowhere-ps\\MudRunner"\nimport sys\nprint("BUILD FAILED: op selects no class")\nsys.exit(1)\n' });
    const ctx = makeContext(d);
    let called = false;
    const r = await modsRun.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), python: { exe: PY }, runAsync: async () => { called = true; return { code: 1, stdout: 'BUILD FAILED', stderr: '' }; } });
    assert.strictEqual(called, false);
    assert.ok(r.notes.includes('game-missing'));
    assert.strictEqual(runall.describe(r).verdict, 'game-missing');
    assert.strictEqual(modsRun.gameDir("DEFAULT_GAME = 'D:/G'\n"), 'D:/G');
    assert.strictEqual(modsRun.gameDir('x = 1'), null);
  } finally { rm(d); }
});

test('C#: an empty coverlet report (0 classes) leaves a note; the run time is from TRX Times, not the sum of tests', async () => {
  const cr = require('../../src/core/tests/csharp-run');
  const d = tmpDir('ps-honest-cs-');
  try {
    writeFiles(d, { 'App.sln': '', 'tests/App.Tests/App.Tests.csproj': '<Project><ItemGroup><PackageReference Include="coverlet.collector" /></ItemGroup></Project>', 'tests/App.Tests/T.cs': '[Fact]\npublic void A() { Assert.True(true); }\n' });
    const ctx = makeContext(d);
    const trx = '<TestRun><Times creation="2026-10-30T10:00:00" start="2026-10-30T10:00:00.000" finish="2026-10-30T10:00:17.000"/>'
      + '<UnitTestResult testName="A" outcome="Passed" duration="00:00:30"/><UnitTestResult testName="B" outcome="Passed" duration="00:00:24"/>'
      + '<Counters total="2" passed="2" failed="0"/></TestRun>';
    const fake = async (exe, args) => {
      const out = args[args.indexOf('--results-directory') + 1];
      fs.mkdirSync(path.join(out, 'g'), { recursive: true });
      fs.writeFileSync(path.join(out, 'projectscore.trx'), trx);
      fs.writeFileSync(path.join(out, 'g', 'coverage.cobertura.xml'), '<coverage><packages></packages></coverage>');
      return { code: 0, stdout: '', stderr: '', ms: 30000 };
    };
    const r = await cr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: fake });
    assert.strictEqual(r.summary.time, 17, 'wall time of the run');
    assert.ok(r.notes.includes('coverlet-empty'));
    assert.ok(!r.coverage);
    assert.match(notes.explain(r.notes), /WPF/);
  } finally { rm(d); }
});

test('two languages in one project with different results: each row keeps its own verdict', async () => {
  const py1 = runall.describe({ lang: 'python', found: true, ran: true, summary: { total: 463, passed: 463, failed: 0, skipped: 0, time: 30 }, notes: [], tests: [] });
  const js1 = runall.describe({ lang: 'js', found: true, ran: true, summary: { total: 45, passed: 44, failed: 1, skipped: 0, time: 2 }, notes: [], tests: [{ name: 'b', status: 'failed' }] });
  assert.deepStrictEqual([py1.verdict, js1.verdict], ['green', 'red']);
  assert.strictEqual(runall.verdict([py1, js1]), 'КРАСНЫЕ');
});

test('the temporary copy is a git repo too: git ls-files and the author e-mail work there; the original is untouched; the copy is removed', () => {
  const d = tmpDir('ps-honest-shadow-');
  try {
    git(d, 'init', '-q', '-b', 'main');
    git(d, 'config', 'user.name', 't'); git(d, 'config', 'user.email', 'shadow@example.invalid'); git(d, 'config', 'commit.gpgsign', 'false');
    writeFiles(d, { 'a.py': 'x = 1\n', 'tests/test_a.py': 'def test_a():\n    assert 1\n', '.gitignore': 'out/\n', 'out/big.bin': 'y' });
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'i');
    const before = treeHash(path.join(d, 'tests'));
    const copy = common.copyProject(d, { linkNodeModules: false });
    const ls = spawnSync('git', ['ls-files'], { cwd: copy.dir, encoding: 'utf8', windowsHide: true }).stdout.split(/\r?\n/).filter(Boolean).sort();
    assert.deepStrictEqual(ls, ['.gitignore', 'a.py', 'tests/test_a.py']);
    assert.strictEqual(spawnSync('git', ['config', 'user.email'], { cwd: copy.dir, encoding: 'utf8', windowsHide: true }).stdout.trim(), 'shadow@example.invalid');
    common.removeTmp(copy.base);
    assert.ok(!fs.existsSync(copy.base), 'the copy with its .git is removed');
    assert.strictEqual(treeHash(path.join(d, 'tests')), before);
    assert.strictEqual(common.gitShadow(path.join(d, 'nope'), d), false);
  } finally { rm(d); }
});

test('work in another branch: main almost empty, dev far ahead - named', () => {
  const d = tmpDir('ps-honest-br-');
  try {
    git(d, 'init', '-q', '-b', 'main');
    git(d, 'config', 'user.name', 't'); git(d, 'config', 'user.email', 't@example.invalid'); git(d, 'config', 'commit.gpgsign', 'false');
    writeFiles(d, { 'README.md': '# x\n' });
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'init');
    assert.strictEqual(repo.workBranch(d), null);
    git(d, 'checkout', '-q', '-b', 'dev');
    for (let i = 0; i < 5; i++) { writeFiles(d, { [`f${i}.py`]: `x = ${i}\n` }); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', `c${i}`); }
    git(d, 'checkout', '-q', 'main');
    assert.strictEqual(repo.workBranch(d), 'dev');
    assert.strictEqual(repo.workBranch(d, { minAhead: 6 }), null);
    assert.strictEqual(repo.workBranch(path.join(d, 'nope')), null);
  } finally { rm(d); }
});
