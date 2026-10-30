'use strict';
// Законы прогона тестов Python (этап 3) на маленьких проектах с известным ответом.
// Нужен Python с pytest и coverage (системный); если их нет - тесты прогона пропускаются,
// разбор отчётов проверяется всегда.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const fc = require('fast-check');
const py = require('../../src/core/tests/python');
const common = require('../../src/core/tests/common');
const testsSection = require('../../src/core/analyzers/tests');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, treeHash, QUIET } = require('./helpers');

const PY = process.platform === 'win32' ? 'python' : 'python3';
const probe = spawnSync(PY, ['-c', 'import pytest, coverage'], { windowsHide: true });
const HAVE_PY = probe.status === 0;
const skip = HAVE_PY ? false : 'no python with pytest and coverage';

const CALC = [
  'def clamp(x, lo, hi):',
  '    if x < lo:',
  '        return lo',
  '    if x > hi:',
  '        return hi',
  '    return x',
  '',
  '',
  'def scale(x):',
  '    """Times two."""',
  '    y = x * 2',
  '    z = y + 0',
  '    return z',
  '',
  '',
  'def sign(x):',
  '    if x > 0:',
  '        return 1',
  '    return -1',
  '',
].join('\n');

const TESTS = [
  'import pytest',
  'from calc.core.calc import clamp, scale, sign',
  '',
  '',
  'def test_clamp_low():',
  '    assert clamp(-5, 0, 10) == 0',
  '',
  '',
  'def test_clamp_inside():',
  '    assert clamp(5, 0, 10) == 5',
  '',
  '',
  'def test_scale_runs():',
  '    scale(2)',
  '',
  '',
  '@pytest.mark.skip(reason="later")',
  'def test_sign_later():',
  '    assert sign(1) == 1',
  '',
].join('\n');

function project(extra = {}) {
  const d = tmpDir('ps-py-');
  writeFiles(d, Object.assign({
    'calc/__init__.py': '',
    'calc/core/__init__.py': '',
    'calc/core/calc.py': CALC,
    'calc/ui/__init__.py': '',
    'calc/ui/window.py': 'from PySide6.QtWidgets import QWidget\n\n\nclass Win(QWidget):\n    pass\n',
    'tests/__init__.py': '',
    'tests/test_calc.py': TESTS,
    'pytest.ini': '[pytest]\ntestpaths = tests\n',
  }, extra));
  return d;
}

async function runPy(d, deep = {}) {
  const ctx = makeContext(d);
  return py.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), deep, python: { exe: PY, own: false } });
}

test('static scan: empty tests, permanent skips, laws', () => {
  const files = { 'tests/test_a.py': 'import pytest\n\ndef test_ok():\n    assert 1\n\ndef test_empty():\n    x = 1\n\n@pytest.mark.skip\ndef test_skipped():\n    assert 0\n\n@pytest.mark.skipif(True, reason="win")\ndef test_cond():\n    assert 0\n\ndef test_raises():\n    with pytest.raises(ValueError):\n        int("x")\n' };
  const r = py.staticScan(Object.keys(files), (f) => files[f]);
  assert.strictEqual(r.count, 5);
  assert.deepStrictEqual(r.empty.map((e) => e.name), ['test_empty']);
  assert.deepStrictEqual(r.skipped.map((e) => e.name), ['test_skipped']);
  assert.strictEqual(r.laws, false);
  const laws = py.staticScan(['tests/test_b.py'], () => 'from hypothesis import given\n\n@given(1)\ndef test_x(a):\n    assert a\n');
  assert.strictEqual(laws.laws, true);
});

test('law: JUnit summary adds up - passed + failed + skipped = total', () => {
  fc.assert(fc.property(fc.array(fc.record({ status: fc.constantFrom('passed', 'failed', 'skipped'), time: fc.float({ min: 0, max: 30, noNaN: true }) }), { maxLength: 40 }), (tests) => {
    const xml = `<testsuite>${tests.map((t, i) => `<testcase classname="m" name="t${i}" time="${t.time}">${t.status === 'failed' ? '<failure message="x"/>' : t.status === 'skipped' ? '<skipped/>' : ''}</testcase>`).join('')}</testsuite>`;
    const parsed = common.parseJunit(xml).tests;
    const s = common.summarize(parsed);
    assert.strictEqual(parsed.length, tests.length);
    assert.strictEqual(s.passed + s.failed + s.skipped, s.total);
    assert.strictEqual(s.failed, tests.filter((t) => t.status === 'failed').length);
  }), { numRuns: 100, seed: 3 });
});

test('law: coverage summary - percentages are 0..100, windows excluded, no branches - null', () => {
  const arbFile = fc.record({
    file: fc.constantFrom('a/core/x.py', 'a/ui/w.py', 'a/util.py', 'game/rules.py'),
    covered: fc.nat({ max: 50 }), extra: fc.nat({ max: 50 }), ui: fc.boolean(), core: fc.boolean(),
  }).map((f) => ({ file: f.file, branches: { covered: f.covered, total: f.covered + f.extra }, lines: { covered: f.covered, total: f.covered + f.extra }, ui: f.ui, core: f.core && !f.ui, missing: [], partial: [] }));
  fc.assert(fc.property(fc.array(arbFile, { maxLength: 12 }), (files) => {
    const s = common.coverageSummary(files);
    for (const v of [s.all.branches, s.core.branches]) assert.ok(v === null || (v >= 0 && v <= 100));
    const nonUi = files.filter((f) => !f.ui);
    assert.strictEqual(s.all.files, nonUi.length);
    if (nonUi.every((f) => f.branches.total === 0)) assert.strictEqual(s.all.branches, null);
  }), { numRuns: 150, seed: 4 });
});

test('classify: core by folder, windows by folder or by import', () => {
  assert.deepStrictEqual(common.classify('app/core/x.py', ''), { ui: false, core: true });
  assert.deepStrictEqual(common.classify('app/core/x.py', 'from PySide6.QtWidgets import QWidget'), { ui: true, core: false });
  assert.deepStrictEqual(common.classify('app/ui/x.py', ''), { ui: true, core: false });
  assert.deepStrictEqual(common.classify('util.py', null), { ui: false, core: false });
});

test('mutate script output: "caught X of Y" in several spellings', () => {
  assert.deepStrictEqual(common.parseMutants('...\nmutants caught: 7 of 9\n'), { caught: 7, total: 9 });
  assert.deepStrictEqual(common.parseMutants('Мутанты: поймано 5 из 5'), { caught: 5, total: 5 });
  assert.deepStrictEqual(common.parseMutants('killed 3/4 mutants'), { caught: 3, total: 4 });
  assert.strictEqual(common.parseMutants('nothing here 3 of 4'), null);
  assert.strictEqual(common.parseMutants('mutants 9 of 4'), null);
});

test('unittest output is parsed', () => {
  assert.deepStrictEqual(py.parseUnittest('...\nRan 12 tests in 0.5s\n\nFAILED (failures=2, errors=1, skipped=3)'), { total: 12, passed: 6, failed: 3, skipped: 3, time: 0.5 });
  assert.deepStrictEqual(py.parseUnittest('Ran 1 test in 0.01s\n\nOK'), { total: 1, passed: 1, failed: 0, skipped: 0, time: 0.01 });
  assert.strictEqual(py.parseUnittest('crash'), null);
});

test('missing packages: from output and from requirements', () => {
  assert.deepStrictEqual(py.missingDeps("E   fixture 'qapp' not found\nModuleNotFoundError: No module named 'torch.nn'"), ['pytest-qt', 'torch']);
  const req = { 'requirements-dev.txt': '-r requirements.txt\npytest>=8\npytest-qt>=4.4 # qt\npyinstaller>=6\n', 'requirements.txt': 'PySide6==6.8\nPillow\n' };
  assert.deepStrictEqual(py.requiredModules(Object.keys(req), (f) => req[f]).map((x) => x.module).sort(), ['PIL', 'PySide6', 'pytest', 'pytestqt']);
});

test('python run: summary, branch coverage of core and of code without windows, read only', { skip }, async () => {
  const d = project();
  try {
    const before = treeHash(d);
    const r = await runPy(d);
    assert.strictEqual(treeHash(d), before, 'the project was changed by the run');
    assert.strictEqual(r.runner, 'pytest');
    assert.ok(r.ran, (r.output || '') + (r.notes || []).join());
    assert.deepStrictEqual({ t: r.summary.total, p: r.summary.passed, f: r.summary.failed, s: r.summary.skipped }, { t: 4, p: 3, f: 0, s: 1 });
    const calc = r.files.find((f) => f.file === 'calc/core/calc.py');
    assert.ok(calc.core && !calc.ui);
    assert.ok(calc.missing.includes(5), 'return hi is not covered');
    assert.ok(calc.partial.includes(4), 'if x > hi is partial');
    const win = r.files.find((f) => f.file === 'calc/ui/window.py');
    assert.ok(win && win.ui, 'never imported window file is still listed, as a window');
    assert.ok(!r.files.some((f) => f.file.endsWith('__init__.py')), 'empty __init__.py are not on the map');
    assert.ok(r.coverage.core.branches < 90 && r.coverage.core.branches > 0);
    assert.strictEqual(r.coverage.coreFound, true);
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { python: r } });
    const rules = sec.findings.map((f) => f.rule);
    assert.ok(rules.includes('tests.coverCore'));
    assert.ok(rules.includes('tests.empty'), 'test_scale_runs has no assert');
    assert.ok(rules.includes('tests.skipped'));
    assert.strictEqual(sec.checks.find((c) => c.id === 'testsGreen').status, 'ok');
    assert.ok(sec.runs[0].files.length >= 2, 'files kept for the coverage map');
  } finally { rm(d); }
});

test('python run: red tests are A with names; the probe finds a blind spot', { skip }, async () => {
  const d = project({ 'tests/test_red.py': 'from calc.core.calc import sign\n\n\ndef test_sign_negative():\n    assert sign(-3) == 1\n' });
  try {
    const r = await runPy(d);
    assert.strictEqual(r.summary.failed, 1);
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { python: r } });
    const red = sec.findings.find((f) => f.rule === 'tests.red');
    assert.strictEqual(red.level, 'A');
    assert.match(red.params.list, /test_sign_negative/);
  } finally { rm(d); }
  const g = project();
  try {
    const r = await runPy(g, { probe: true });
    const blind = r.probe.filter((p) => !p.caught).map((p) => p.name);
    const caught = r.probe.filter((p) => p.caught).map((p) => p.name);
    assert.ok(blind.includes('scale'), JSON.stringify(r.probe));
    assert.ok(caught.includes('clamp'), JSON.stringify(r.probe));
    const sec = testsSection.analyze(g, { ...QUIET, testRuns: { python: r } });
    assert.ok(sec.findings.some((f) => f.rule === 'tests.blind' && f.params.name === 'scale'));
  } finally { rm(g); }
});

test('python run: a flaky test is caught over three runs; mutate.py result is read', { skip }, async () => {
  const flaky = [
    'import os',
    '',
    '',
    'def test_sometimes():',
    '    n = int(open(".count").read()) if os.path.exists(".count") else 0',
    '    open(".count", "w").write(str(n + 1))',
    '    assert n >= 1',
    '',
  ].join('\n');
  const d = project({ 'tests/test_flaky.py': flaky, 'tools/mutate.py': 'print("mutants caught: 3 of 4")\n' });
  try {
    const r = await runPy(d, { flaky: true, mutants: true });
    assert.deepStrictEqual(r.flaky.map((n) => n.split('::').pop()), ['test_sometimes']);
    assert.deepStrictEqual({ c: r.mutants.caught, t: r.mutants.total }, { c: 3, t: 4 });
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { python: r } });
    assert.ok(sec.findings.some((f) => f.rule === 'tests.flaky'));
    assert.ok(sec.findings.some((f) => f.rule === 'tests.mutantsSurvived' && f.params.survived === 1));
    assert.ok(!fs.existsSync(path.join(d, '.count')), 'the counter lives only in the temp copy');
  } finally { rm(d); }
});

test('python run: missing packages - tests are not run, the environment is blamed, not the code', { skip }, async () => {
  const d = project({ 'requirements-dev.txt': 'pytest\nsurely-missing-package-xyz\n' });
  try {
    const r = await runPy(d);
    assert.strictEqual(r.ran, false);
    assert.deepStrictEqual(r.missing, ['surely-missing-package-xyz']);
    const sec = testsSection.analyze(d, { ...QUIET, testRuns: { python: r } });
    assert.ok(sec.findings.some((f) => f.rule === 'tests.env'));
    assert.ok(!sec.findings.some((f) => f.rule === 'tests.red'));
    assert.strictEqual(sec.checks.find((c) => c.id === 'testsGreen').status, 'skip');
  } finally { rm(d); }
});

test('tests section: no tests at all - A; static only - a note, not a run', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'main.py': 'print(1)\n' });
    const r = testsSection.analyze(d, { ...QUIET });
    assert.deepStrictEqual(r.findings.map((f) => [f.rule, f.level]), [['tests.none', 'A']]);
    writeFiles(d, { 'tests/test_a.py': 'def test_a():\n    assert True\n', 'tools/mutate.py': '' });
    const s = testsSection.analyze(d, { ...QUIET });
    assert.strictEqual(s.note.ru, 'без прогона - только чтение тестов');
    assert.strictEqual(s.checks.find((c) => c.id === 'testsGreen').status, 'skip');
    assert.strictEqual(s.checks.find((c) => c.id === 'mutants').status, 'skip');
    assert.ok(s.findings.some((f) => f.rule === 'tests.noLaws'));
  } finally { rm(d); }
});

test('copy: only tracked and new files, junction-free removal leaves the original intact', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'a.py': 'x', 'node_modules/pkg/index.js': 'y', 'sub/b.py': 'z' });
    const before = treeHash(d);
    const c = common.copyProject(d);
    assert.ok(fs.existsSync(path.join(c.dir, 'sub', 'b.py')));
    assert.ok(fs.existsSync(path.join(c.dir, 'node_modules', 'pkg', 'index.js')), 'node_modules linked');
    common.removeTmp(c.base);
    assert.ok(!fs.existsSync(c.base));
    assert.strictEqual(treeHash(d), before, 'removing the copy must not delete through the link');
  } finally { rm(d); }
});

test('tests section from ready run results: not run, red without names, no core folder, mutants', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'tests/test_a.py': 'def test_a():\n    assert True\n', 'tools/mutate.py': '' });
    const cov = (core, all, coreFound) => ({ core: { branches: core }, all: { branches: all }, coreFound });
    const sec = (runs) => testsSection.analyze(d, { ...QUIET, testRuns: runs });
    const st = (r, id) => r.checks.find((c) => c.id === id);
    let r = sec({ python: { lang: 'python', found: true, ran: false, notes: ['exit 3'] } });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule === 'tests.notRun').map((f) => f.params.why), [{ ru: 'код выхода 3', en: 'exit code 3' }], 'the reason is said in words');
    assert.strictEqual(st(r, 'testsGreen').status, 'fail');
    r = sec({ python: { lang: 'python', found: true, ran: true, summary: { total: 3, failed: 2 }, tests: [], coverage: cov(95, 85, false), slow: [{ name: 's', time: 7 }], mutants: { caught: 4, total: 4 } } });
    assert.strictEqual(r.findings.find((f) => f.rule === 'tests.red').params.list, '?');
    assert.strictEqual(st(r, 'coverCore').note.ru, 'ядро не выделено папкой - считается весь код без окон');
    assert.strictEqual(st(r, 'mutants').status, 'ok');
    assert.ok(r.findings.some((f) => f.rule === 'tests.slow'));
    r = sec({ python: { lang: 'python', found: true, ran: true, summary: { total: 3, failed: 0 }, tests: [], coverage: cov(40, 50, true), mutants: { caught: null, total: null } } });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule.startsWith('tests.cover')).map((f) => [f.rule, f.level]), [['tests.coverCore', 'A'], ['tests.coverAll', 'B']]);
    assert.strictEqual(st(r, 'mutants').note.ru, 'скрипт мутантов отработал, но итог не прочитан');
    r = sec({ python: { lang: 'python', found: true, ran: true, summary: { total: 3, failed: 0 }, tests: [], notes: ['no-coverage'], flaky: [], probe: [{ name: 'f', caught: true }] } });
    assert.ok(r.findings.some((f) => f.rule === 'tests.noCoverage'));
    assert.strictEqual(st(r, 'flaky').status, 'ok');
    assert.strictEqual(st(r, 'probe').status, 'ok');
    r = sec({ python: { lang: 'python', found: false } });
    assert.strictEqual(st(r, 'testsGreen').status, 'skip');
  } finally { rm(d); }
});

// Подменённый запуск Python: проверка инструментов, unittest без pytest, отмена, тайм-аут,
// мутанты без итога - без настоящего интерпретатора.
function fakePy(answers) {
  return async (exe, args) => {
    const line = args.join(' ');
    for (const [re, out] of answers) if (re.test(line)) return typeof out === 'function' ? out() : out;
    return { code: 0, stdout: '', stderr: '' };
  };
}

test('python run with a fake interpreter: no python, unittest only, cancel, timeout, unreadable mutants', async () => {
  const d = tmpDir('ps-pyfake-');
  try {
    writeFiles(d, { 'tests/test_a.py': 'import unittest\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertTrue(True)\n', 'tools/mutate.py': '' });
    const ctx = makeContext(d);
    const go = (answers, deep) => py.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), python: { exe: 'py', own: true, venv: '.venv' }, runAsync: fakePy(answers), deep });
    assert.deepStrictEqual((await go([[/find_spec/, { code: 1, stdout: '' }]])).notes, ['no-python']);
    const ut = await go([[/find_spec/, { code: 0, stdout: '\n\n' }], [/unittest/, { code: 0, stdout: '', stderr: 'Ran 3 tests in 0.2s\n\nOK' }]]);
    assert.strictEqual(ut.runner, 'unittest');
    assert.deepStrictEqual(ut.notes, ['venv-no-pytest:.venv', 'no-coverage']);
    assert.deepStrictEqual(ut.summary, { total: 3, passed: 3, failed: 0, skipped: 0, time: 0.2 });
    assert.strictEqual(ut.python, '.venv');
    assert.strictEqual(ut.mutantScript, 'tools/mutate.py');
    const cancelled = await go([[/find_spec/, { code: 0, stdout: 'pytest\n' }], [/pytest/, { cancelled: true, stdout: '', stderr: '' }]]);
    assert.ok(cancelled.notes.includes('cancelled'));
    const slow = await go([[/find_spec/, { code: 0, stdout: 'pytest\n' }], [/-m pytest/, { timedOut: true, code: null, stdout: 'x', stderr: '' }]]);
    assert.ok(slow.notes.includes('timeout:15'));
    assert.ok(slow.notes.includes('exit null'));
    const mut = await go([[/find_spec/, { code: 0, stdout: '\n\n' }], [/unittest/, { code: 0, stdout: '', stderr: 'Ran 1 test in 0.1s\n\nOK' }], [/mutate\.py/, { code: 0, stdout: 'done', stderr: '' }]], { mutants: true });
    assert.deepStrictEqual(mut.mutants, { caught: null, total: null, script: 'tools/mutate.py' });
  } finally { rm(d); }
});
