'use strict';
// Ложные находки быстрой оценки (ревью 30.10): Б8 модели, Б10 законы с default_rng, Б11 проверки в
// помощниках и кириллица в именах C#, Б12 большая история, Б13/Б20 память по словам, Б14 то, что на
// GitHub, Б15 mutation_check.py и *-mutate.js, Б21 /регулярки/ в разборе JS, Б22 чужие теги, В1, Б9.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const python = require('../../src/core/tests/python');
const js = require('../../src/core/tests/js');
const csharp = require('../../src/core/tests/csharp');
const parse = require('../../src/core/code/parse');
const health = require('../../src/core/analyzers/health');
const models = require('../../src/core/analyzers/models');
const security = require('../../src/core/analyzers/security');
const files = require('../../src/core/files');
const repo = require('../../src/core/repo');
const { scoreProject } = require('../../src/core/report');
const { main } = require('../../src/cli');
const { tmpDir, rm, writeFiles, git, QUIET } = require('./helpers');

const reader = (map) => (f) => (f in map ? map[f] : null);

test('Б10: seeded numpy generators are laws', () => {
  for (const src of ['rng = np.random.default_rng(seed)', 'np.random.seed(7)', 'random.seed(1)', 'r = RandomState(3)']) {
    const st = python.staticScan(['tests/test_a.py'], reader({ 'tests/test_a.py': `${src}\n\ndef test_a():\n    assert 1\n` }));
    assert.strictEqual(st.laws, true, src);
  }
  assert.strictEqual(python.staticScan(['tests/test_a.py'], reader({ 'tests/test_a.py': 'def test_a():\n    assert 1\n' })).laws, false);
});

test('Б11: a check inside an own helper counts - Python, JS (expect.poll, expectXxx, waitForFunction), C# with Cyrillic names', () => {
  const py = python.staticScan(['tests/test_a.py', 'tests/helpers.py'], reader({
    'tests/helpers.py': 'def same(a, b):\n    assert a == b\n',
    'tests/test_a.py': 'from helpers import same\n\n\ndef check_twice(x):\n    same(x, x)\n\n\ndef test_a():\n    check_twice(1)\n\n\ndef test_b():\n    same(1, 1)\n\n\ndef test_empty():\n    print(1)\n',
  }));
  assert.deepStrictEqual(py.empty.map((e) => e.name), ['test_empty']);
  const jsr = js.staticScan(['tests/a.spec.js', 'tests/helpers.js'], reader({
    'tests/helpers.js': 'function expectInside(a) { expect(a).toBeTruthy(); }\nconst same = (a, b) => assert.deepStrictEqual(a, b);\nmodule.exports = { expectInside, same };\n',
    'tests/a.spec.js': [
      "test('poll', async () => { await expect.poll(() => 1).toBe(1); });",
      "test('own', () => { expectInside(1); });",
      "test('arrow helper', () => { same(1, 1); });",
      "const waitFor = (page, fn) => page.waitForFunction(fn);",
      "test('waits', async ({ page }) => { await waitFor(page, () => true); });",
      "test('empty', () => { run(); });",
      "const text = \"test.skip('later', () => {})\";",
      "test('regex', () => { const r = /`[^`]*`/g; assert.ok(r); });",
    ].join('\n'),
  }));
  assert.deepStrictEqual(jsr.empty.map((e) => e.name), ['empty']);
  assert.deepStrictEqual(jsr.skipped, [], 'test.skip inside a string is not a test');
  assert.strictEqual(jsr.count, 6);
  const cs = csharp.staticScan(['tests/A.Tests/T.cs'], reader({
    'tests/A.Tests/T.cs': [
      'public class T {',
      '  private static void SamePixels(int a, int b) { Assert.Equal(a, b); }',
      '  [Fact]',
      '  public void отмеченная_папка_попадает_в_выбор() { SamePixels(1, 1); }',
      '  [Fact]',
      '  public void пустой_тест() { var x = 1; }',
      '}',
    ].join('\n'),
  }));
  assert.deepStrictEqual(cs.empty.map((e) => e.name), ['пустой_тест'], 'Cyrillic name, not «?»');
});

test('Б21 law: strip keeps the length and lines of any JS with regex literals (random code, seed)', () => {
  const piece = fc.constantFrom('a / b', 'x = /`[^`]*`/g;', 'if (/a?b?/.test(s)) {}', '"q`"', "'/'", 'return /x/;', '`t ${1}`', '// c `\n', 'y = (1) / 2 / 3;', '\n');
  fc.assert(fc.property(fc.array(piece, { maxLength: 12 }), (parts) => {
    const text = parts.join(' ');
    const out = parse.strip(text, 'js');
    assert.strictEqual(out.length, text.length);
    assert.strictEqual(out.split('\n').length, text.split('\n').length);
    return true;
  }), { seed: 3013, numRuns: 400 });
  const src = 'function langOf(s) {\n  return s.replace(/`[^`]*`/g, " ");\n}\n\nfunction cyrShare(t) {\n  return t ? 1 : 0;\n}\nconst a = /a?b?c?/;\nwindow.alert = function () {};\n';
  const fns = parse.functions(src, 'js');
  assert.deepStrictEqual(fns.map((f) => [f.name, f.length]), [['langOf', 3], ['cyrShare', 3], ['(anonymous)', 1]]);
  assert.strictEqual(fns[0].complexity, 1, '? inside a regex is not a branch');
  // В1: обёртка на весь файл - не «длинная функция».
  const big = `(function () {\n${'  var x = 1;\n'.repeat(40)}  function inner() { return 1; }\n})();\n`;
  assert.ok(!parse.functions(big, 'js').some((f) => f.name === '(anonymous)'));
});

test('Б13/Б20: memory file by words, not by substring', () => {
  const d = tmpDir('ps-mem-');
  try {
    const fm = (n, desc) => `---\nname: ${n}\ndescription: "${desc}"\n---\n`;
    writeFiles(d, {
      'p/memory/github-publication-queue.md': fm('x', 'publish'),
      'p/memory/gitea-descriptions-and-programms-order.md': fm('x', 'order'),
      'p/memory/hub-all-html.md': fm('x', 'all html into the hub'),
      'p/memory/teardown-workshop-texts.md': fm('x', 'texts'),
    });
    const list = health.memoryFiles(d);
    assert.strictEqual(path.basename(health.findMemory(list, ['Programms', 'ALEXalesha.github.io', 'Hub']).file), 'hub-all-html.md');
    assert.strictEqual(path.basename(health.findMemory(list, ['TearDownMyMods', 'TeardownMods']).file), 'teardown-workshop-texts.md');
    assert.strictEqual(health.findMemory(list.filter((f) => !f.includes('hub-all')), ['Hub']), null, '«hub» inside «github» is not the word hub');
  } finally { rm(d); }
});

test('Б8: models from git only when git has models; score passport (2048) is read', () => {
  const d = tmpDir('ps-models-');
  try {
    const passport = { eval: { games: 100, seed: 5 }, results: { random: { avg_score: 1000 }, corner: { avg_score: 2500 }, novice: { avg_score: 13000 }, strong: { avg_score: 60000 } } };
    writeFiles(d, { 'game/models/net.npz': 'x', 'game/models/passport.json': JSON.stringify(passport), '.gitignore': 'runs/\n', 'README.md': '# x\n' });
    git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.name', 't'); git(d, 'config', 'user.email', 't@example.invalid'); git(d, 'config', 'commit.gpgsign', 'false');
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'i');
    for (let i = 0; i < 5; i++) writeFiles(d, { [`runs/parts/p${i}.npz`]: 'y' });
    const r = models.analyze(d, {});
    assert.deepStrictEqual(r.tiles.map((t) => t.file), ['game/models/net.npz']);
    assert.strictEqual(r.tiles[0].verdict, 'good');
    assert.strictEqual(r.tiles[0].heldOut, true);
    assert.ok(!r.findings.some((f) => f.rule === 'models.unmeasured'));
    const weak = models.scorePassportOf(JSON.stringify({ results: { random: { avg_score: 1000 }, novice: { avg_score: 900 }, strong: { avg_score: 1100 } } }));
    assert.strictEqual(weak.verdict, 'weak');
    assert.strictEqual(models.scorePassportOf('{"results":{"strong":{"avg_score":5}}}'), null);
    assert.strictEqual(models.scorePassportOf('nope'), null);
  } finally { rm(d); }
});

test('Б9/Б18: weighted models show their score and weight, not «no score»', async () => {
  const d = tmpDir('ps-models-cli-');
  try {
    writeFiles(d, { 'models/net.npz': 'x', 'README.md': '# x\n' });
    const rep = scoreProject(d, { ...QUIET });
    assert.strictEqual(rep.extras.models.weight, 10);
    let out = '';
    await main([d], { out: (s) => { out += s; }, err: () => {} }, { PROJECTSCORE_DATA: QUIET.dataDir });
    assert.match(out, /Модели \(10\): (\d+\/100|не проверено)/);
    assert.doesNotMatch(out, /Модели \(без баллов\)/);
    assert.ok(rep.summary.lost.every((l) => l.section !== 'models' || l.total > 0));
  } finally { rm(d); }
});

test('Б22: tags of other packages published from this repo are not its tags; Б14: what is on GitHub is checked', () => {
  const d = tmpDir('ps-tags-');
  try {
    git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.name', 't'); git(d, 'config', 'user.email', 't@example.invalid'); git(d, 'config', 'commit.gpgsign', 'false');
    writeFiles(d, { 'package.json': '{"name":"other-app","version":"1.0.4"}' });
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'publish other'); git(d, 'tag', 'v1.0.4');
    writeFiles(d, { 'package.json': '{"name":"hub","version":"1.1.0"}' });
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'hub'); git(d, 'tag', 'v1.1.0');
    assert.deepStrictEqual(files.ownTags(d), ['v1.1.0']);
    assert.deepStrictEqual(files.gitTags(d).sort(), ['v1.0.4', 'v1.1.0']);
    // remote-tracking ветка GitHub - её и проверяем.
    git(d, 'remote', 'add', 'gh-App', 'https://github.com/ALEXalesha/App.git');
    git(d, 'update-ref', 'refs/remotes/gh-App/main', 'HEAD');
    assert.deepStrictEqual(repo.githubRefs(d), ['gh-App/main']);
  } finally { rm(d); }
});

test('Б12: a history bigger than the buffer is read commit by commit, not called «not a git repository»', () => {
  const calls = [];
  const run = (cmd, args) => {
    calls.push(args.join(' '));
    if (args.includes('--all') && args.includes('-p')) return { code: null, stdout: '', stderr: '', error: 'ENOBUFS' };
    if (args.includes('--format=%h')) return { code: 0, stdout: 'aaa\nbbb\n', stderr: '' };
    if (args.includes('aaa')) return { code: 0, stdout: '@@@commit aaa\n+++ b/a.js\n+const t = "ghp_' + 'A'.repeat(36) + '";\n', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  const r = security.scanHistory('.', new Set(), true, run);
  assert.strictEqual(r.status, 'fail');
  assert.strictEqual(r.findings[0].rule, 'security.secretHistory');
  assert.ok(calls.some((c) => c.includes('-1') && c.includes('bbb')));
  const bad = security.scanHistory('.', new Set(), true, () => ({ code: 128, stdout: '', stderr: 'fatal: bad revision' }));
  assert.strictEqual(bad.note, 'history-error');
  const nogit = security.scanHistory('.', new Set(), true, () => ({ code: 128, stdout: '', stderr: 'fatal: not a git repository' }));
  assert.strictEqual(nogit.note, 'no-git');
});
