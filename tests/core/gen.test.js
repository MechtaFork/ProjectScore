'use strict';
// П-725: ProjectScore сам пишет тесты (без ИИ). Законы на мутанты, отбор, патч и ветку, запись
// значений, разбор вывода харнессов и сквозной прогон на маленьких проектах Python и JS.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const fc = require('fast-check');
const { codeMask, mutate, spread } = require('../../src/core/gen/mutants');
const sel = require('../../src/core/gen/select');
const { makePatch, toBranch, branchName, BRANCH_RE } = require('../../src/core/gen/patch');
const lit = require('../../src/core/gen/js/lit');
const py = require('../../src/core/gen/python');
const js = require('../../src/core/gen/javascript');
const lua = require('../../src/core/gen/lua');
const cs = require('../../src/core/gen/csharp');
const gen = require('../../src/core/gen');
const { tmpDir, rm, writeFiles, git, treeHash } = require('./helpers');

const RUNS = { numRuns: 200, seed: 20261213 };

// ---------- мутанты ----------
const arbCode = fc.array(fc.constantFrom('a < b', 'x >= 10', 'y = y + 1', 'if a == b and c', "s = 'a < b'", '# x > 1', 'n = n * 2', 'return True', '"q + 1"', 'z != 0 or w'), { minLength: 1, maxLength: 12 }).map((l) => l.join('\n'));

test('mutants: each one changes exactly one place, only in code, within the lines asked', () => {
  fc.assert(fc.property(arbCode, fc.integer({ min: 1, max: 6 }), fc.integer({ min: 0, max: 8 }), (text, from, span) => {
    const to = from + span;
    const mask = codeMask(text, 'python');
    const lines = text.split('\n');
    for (const m of mutate(text, 'python', from, to, 50)) {
      assert.ok(m.line >= from && m.line <= to, 'line in range');
      assert.notStrictEqual(m.text, text);
      const off = lines.slice(0, m.line - 1).reduce((a, l) => a + l.length + 1, 0) + m.col - 1;
      assert.strictEqual(m.text, text.slice(0, off) + m.to + text.slice(off + m.from.length), 'one replacement at the reported place');
      for (let k = off; k < off + m.from.length; k++) assert.ok(mask[k], 'never inside strings or comments');
    }
  }), RUNS);
});

test('mutants: deterministic, limited and spread over kinds', () => {
  const text = 'def f(a, b):\n    if a < b and a > 0:\n        return a + b * 2 - 1\n    return a == b or not a\n';
  const all = mutate(text, 'python', 1, 9, 100);
  assert.deepStrictEqual(mutate(text, 'python', 1, 9, 100).map((m) => m.text), all.map((m) => m.text));
  const few = mutate(text, 'python', 1, 9, 5);
  assert.strictEqual(few.length, 5);
  assert.ok(new Set(few.map((m) => m.desc.replace(/\d+/g, 'N'))).size === 5, 'five different kinds, not five "+1"');
  assert.ok(!all.some((m) => m.line === 1), 'the def line is not mutated');
  assert.deepStrictEqual(spread([{ desc: 'a', line: 1, col: 1 }], 3).length, 1);
  // Первые по строкам - одни «+ -> -»: без разброса по правилам взялись бы только они.
  const plus = mutate('def g(a):\n    s = a + 1 + 2 + 3 + 4 + 5\n    return s < 9 or s > 99\n', 'python', 1, 9, 6);
  assert.strictEqual(plus.length, 6);
  assert.ok(new Set(plus.map((m) => m.desc.replace(/\d+/g, 'N'))).size >= 5, JSON.stringify(plus.map((m) => m.desc)));
  assert.ok(plus.some((m) => m.line === 3), 'the line after a run of one kind still gets mutants');
  assert.ok(plus.every((m, i) => !i || plus[i - 1].line < m.line || (plus[i - 1].line === m.line && plus[i - 1].col <= m.col)), 'in file order');
});

test('mutants: masks per language (strings, comments, Lua long strings, C# chars and verbatim)', () => {
  const cases = [
    ['js', "const s = 'a < b'; // x > 1\nconst t = `q ${1 + 2}`; /* y < 2 */ const z = a < b;"],
    ['lua', 'local s = "a < b" -- x > 1\nlocal t = [[ y < 2 ]] --[[ z > 3 ]]\nreturn a < b'],
    ['csharp', 'var c = \'<\'; var s = @"a < ""b"""; var n = "\\" > "; return a < b;'],
    ['python', 's = """a < b\nc > d"""\nreturn a < b'],
  ];
  for (const [lang, text] of cases) {
    const ms = mutate(text, lang, 1, 99, 100).filter((m) => /</.test(m.from));
    assert.strictEqual(ms.length, 1, `${lang}: only the real comparison`);
    assert.ok(ms[0].line === text.split('\n').length, `${lang}: on the last line`);
  }
  assert.ok(mutate('a = 0x10 + v2', 'js', 1, 1, 50).every((m) => !/^\d/.test(m.from) || m.from === '0'), 'no numbers inside names');
});

// ---------- отбор ----------
const arbKills = fc.array(fc.array(fc.integer({ min: 0, max: 7 }), { maxLength: 4 }), { minLength: 1, maxLength: 12 });

test('select: kept tests catch every caught mutant, each adds something, nothing kept for free', () => {
  fc.assert(fc.property(arbKills, (perMutant) => {
    const ids = Array.from({ length: 8 }, (_, i) => `t${i}`);
    const mutants = perMutant.map((ks, i) => ({ key: `m${i}`, killedBy: [...new Set(ks)].map((k) => `t${k}`) }));
    const r = sel.select(ids, mutants);
    const caught = new Set(mutants.filter((m) => m.killedBy.length).map((m) => m.key));
    const byKept = new Set(r.kept.flatMap((k) => k.kills));
    assert.deepStrictEqual([...byKept].sort(), [...caught].sort(), 'no caught mutant lost');
    assert.strictEqual(r.caught, caught.size);
    assert.ok(r.kept.every((k) => k.kills.length > 0));
    assert.strictEqual(r.kept.length + r.dropped.length, ids.length);
    for (const d of r.dropped) {
      const own = mutants.filter((m) => m.killedBy.includes(d.id)).map((m) => m.key);
      assert.strictEqual(d.why === 'catches-nothing', own.length === 0);
      if (d.why === 'duplicate') assert.ok(own.every((k) => byKept.has(k)));
    }
    // В порядке отбора (сильные первыми) каждый взятый добавляет мутанта, которого не ловят взятые до него.
    const strength = (k) => k.kills.length;
    const order = r.kept.slice().sort((a, b) => strength(b) - strength(a) || a.id.localeCompare(b.id));
    const before = new Set();
    for (const k of order) {
      assert.ok(k.kills.some((x) => !before.has(x)), `${k.id} adds nothing new`);
      k.kills.forEach((x) => before.add(x));
    }
  }), RUNS);
  // Два одинаковых теста: остаётся один, второй - дубликат.
  const twin = sel.select(['a', 'b'], [{ key: 'm', killedBy: ['a', 'b'] }]);
  assert.deepStrictEqual([twin.kept.map((k) => k.id), twin.dropped], [['a'], [{ id: 'b', why: 'duplicate' }]]);
});

test('stable and killers: two green runs only; fail, error, hang and broken file count as caught', () => {
  const a = new Map([['x', 'pass'], ['y', 'pass'], ['z', 'fail'], ['w', 'pass']]);
  const b = new Map([['x', 'pass'], ['y', 'fail'], ['z', 'fail']]);
  const r = sel.stable(['x', 'y', 'z', 'w', 'v'], a, b);
  assert.deepStrictEqual(r.ok, ['x']);
  assert.deepStrictEqual(Object.fromEntries(r.dropped.map((d) => [d.id, d.why])), { y: 'unstable', z: 'fails-on-real-code', w: 'unstable', v: 'not-run' });
  const run = { results: new Map([['f.py::a', 'pass'], ['f.py::b', 'fail'], ['f.py::c', 'error']]), hung: 'f.py::d', loadErrors: ['g.py'] };
  assert.deepStrictEqual(sel.killers(['f.py::a', 'f.py::b', 'f.py::c', 'f.py::d', 'g.py::e', 'h.py::q'], run), ['f.py::b', 'f.py::c', 'f.py::d', 'g.py::e']);
});

// ---------- патч и ветка ----------
test('patch: git apply takes it, new files and replaced files, with and without the last newline', () => {
  const dir = tmpDir('ps-gen-patch-');
  try {
    writeFiles(dir, { 'a.txt': 'one\ntwo\n', 'tests/old.py': 'x = 1' });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'core.autocrlf', 'false');
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
    const files = [{ path: 'tests/new_test.py', content: 'assert 1\nassert 2\n' }, { path: 'tests/old.py', content: 'x = 2\ny = 3' }, { path: 'tests/empty.py', content: '' }];
    const patch = makePatch(files, (p) => (fs.existsSync(path.join(dir, p)) ? fs.readFileSync(path.join(dir, p), 'utf8') : null));
    fs.writeFileSync(path.join(dir, 'p.patch'), patch);
    const r = spawnSync('git', ['apply', 'p.patch'], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    for (const f of files) assert.strictEqual(fs.readFileSync(path.join(dir, f.path), 'utf8'), f.content);
    assert.strictEqual(makePatch([]), '');
  } finally { rm(dir); }
});

test('branch: tests/score-<date> with one commit; working folder, index and HEAD untouched; second one gets -2', () => {
  const dir = tmpDir('ps-gen-branch-');
  try {
    writeFiles(dir, { 'src/a.py': 'def f(x):\n    return x\n' });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
    fs.writeFileSync(path.join(dir, 'local.txt'), 'not committed');
    const before = { tree: treeHash(dir), head: git(dir, 'rev-parse', 'HEAD'), status: git(dir, 'status', '--porcelain') };
    const files = [{ path: 'tests/test_score_gen_a.py', content: 'import a\n' }];
    const date = new Date('2026-12-13T10:00:00Z');
    const r = toBranch(dir, files, { date });
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.branch, 'tests/score-2026-12-13');
    assert.strictEqual(git(dir, 'show', `${r.branch}:tests/test_score_gen_a.py`), 'import a\n');
    assert.strictEqual(git(dir, 'rev-parse', `${r.branch}^`), before.head);
    assert.strictEqual(git(dir, 'rev-parse', 'HEAD'), before.head);
    assert.strictEqual(git(dir, 'status', '--porcelain'), before.status);
    const after = treeHash(dir);
    assert.notStrictEqual(after, null);
    assert.ok(!fs.existsSync(path.join(dir, 'tests')), 'nothing written to the working folder');
    const r2 = toBranch(dir, files, { date });
    assert.strictEqual(r2.branch, 'tests/score-2026-12-13-2');
    assert.deepStrictEqual(toBranch(path.join(dir, 'src'), files), { ok: false, error: 'not-a-git-repo' });
    assert.ok(BRANCH_RE.test(branchName(date)) && !BRANCH_RE.test('main'));
  } finally { rm(dir); }
});

// ---------- запись значений JS ----------
const arbPlain = fc.letrec((tie) => ({
  v: fc.oneof({ depthSize: 'small' }, fc.constant(undefined), fc.constant(null), fc.boolean(), fc.integer(), fc.double(), fc.string(), fc.constantFrom(-0, NaN, Infinity, -Infinity),
    fc.array(tie('v'), { maxLength: 4 }), fc.dictionary(fc.string({ maxLength: 5 }), tie('v'), { maxKeys: 4 })),
})).v;

test('lit: written source reads back the same value (also -0, NaN, infinities, odd keys)', () => {
  fc.assert(fc.property(arbPlain, (v) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).includes('__proto__')) return;
    assert.ok(lit.plain(v));
    const back = vm.runInNewContext(`(${lit.src(v)})`);
    assert.strictEqual(lit.src(back), lit.src(v));
    assert.ok(lit.same(lit.clone(v), v));
  }), RUNS);
  assert.ok(!lit.plain(new Date()) && !lit.plain(() => 1) && !lit.plain(new Map()) && !lit.plain(Symbol('s')));
  assert.ok(lit.plain(vm.runInNewContext('[1, { a: [2] }]')), 'values from a page window are plain too');
});

// ---------- разбор вывода ----------
test('parsers: TAP, harness output, Lua probe lines, TRX', () => {
  const tap = js.parseTap('TAP version 13\nok 1 - src/a.js: f\nnot ok 2 - src/a.js: g # time\n  ok 1 - sub\n', 'tests/x.cjs');
  assert.deepStrictEqual([...tap], [['tests/x.cjs::src/a.js: f', 'pass'], ['tests/x.cjs::src/a.js: g', 'fail']]);
  const run = lua.parseRun('checks: 3 passed\n  FAIL score-gen clamp: {1} -> ok {2}, expected ok {1}\nRESULT: FAIL', 'm/tests/score_gen_law.lua', ['clamp', 'hash']);
  assert.deepStrictEqual([...run.results.values()], ['fail', 'pass']);
  assert.strictEqual(lua.parseRun('boom', 'f', ['a']).loaded, false);
  const pr = lua.parseProbe('PSGEN\tcase\tf\t{1}\tok {2}\nPSGEN\tcase\tg\t{1}\traises\nPSGEN\tdrop\tg\t3\t4\tnot deterministic\nPSGEN\tfn\tf\t1\t2\tx\tnum\nPSGEN\tdone\nPSGEN\tfn\tz\t1\t1\tx\tnum\n', 'tornado');
  assert.deepStrictEqual(pr.targets.map((t) => [t.name, t.cases.length, t.file, t.start, t.end]), [['f', 1, 'tornado/mod/main.lua', 1, 2]]);
  assert.deepStrictEqual(pr.dropped.map((d) => d.why), ['not deterministic']);
  const trx = cs.parseTrx('<UnitTestResult testName="ProjectScore.Generated.ScoreGen_Calc.Add" outcome="Passed" /><UnitTestResult testName="ProjectScore.Generated.ScoreGen_Calc.Sub" outcome="Failed" /><UnitTestResult testName="Other.T" outcome="Passed" />',
    (s) => (s.startsWith('ScoreGen_Calc.') ? `t/ScoreGen/ScoreGen_Calc.cs::${s}` : null));
  assert.deepStrictEqual([...trx], [['t/ScoreGen/ScoreGen_Calc.cs::ScoreGen_Calc.Add', 'pass'], ['t/ScoreGen/ScoreGen_Calc.cs::ScoreGen_Calc.Sub', 'fail']]);
  assert.deepStrictEqual(py.parseLines('noise\n{"a":1}\n{bad\n'), [{ a: 1 }]);
});

test('C#: public static methods with simple parameters, their lines, purity and pairs of projects', () => {
  const src = [
    'namespace N {',
    '  public static class Calc {',
    '    public static int Add(int a, int b) => a + b;',
    '    public static string Up(string s)',
    '    {',
    '        if (s == "}") { return "{"; }',
    '        return s.ToUpper();',
    '    }',
    '    public static void Log(string s) { }',
    '    public static int Now(int a) { return DateTime.Now.Second + a; }',
    '    public static int Ref(ref int a) { return a; }',
    '    private static int Hidden(int a) { return a; }',
    '  }',
    '}',
  ].join('\n');
  const ms = cs.methods(src);
  assert.deepStrictEqual(ms.map((m) => [m.cls, m.name, m.kinds.join(','), m.start, m.end]), [['Calc', 'Add', 'int,int', 3, 3], ['Calc', 'Up', 'string', 4, 8]]);
  const files = ['src/Lib/Lib.csproj', 'src/Ui/Ui.csproj', 'tests/T/T.csproj'];
  const read = (f) => ({
    'src/Lib/Lib.csproj': '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>',
    'src/Ui/Ui.csproj': '<Project><PropertyGroup><UseWPF>true</UseWPF></PropertyGroup></Project>',
    'tests/T/T.csproj': '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="xunit" /><ProjectReference Include="..\\..\\src\\Lib\\Lib.csproj" /><ProjectReference Include="..\\..\\src\\Ui\\Ui.csproj" /></ItemGroup></Project>',
  })[f];
  assert.deepStrictEqual(cs.pairs(files, read).map((p) => [p.test, p.lib, p.asm, p.tfm]), [['tests/T/T.csproj', 'src/Lib/Lib.csproj', 'Lib', 'net8.0']]);
  assert.ok(cs.found(files, read) && !cs.found(['a.csproj'], () => '<Project/>'));
  const t = { cls: 'Calc', name: 'Add', kinds: ['int', 'int'], start: 3, full: 'N.Calc', pair: { testDir: 'tests/T' }, cases: [{ args: '1, 2', expect: 'ok', value: '3' }, { args: '0, 0', expect: 'raises', value: 'X' }] };
  const out = cs.files([t], new Map(), '9.9');
  assert.strictEqual(out[0].path, 'tests/T/ScoreGen/ScoreGen_Calc.cs');
  assert.ok(out[0].content.includes('Assert.Equal((object)(3), Call(() => N.Calc.Add(1, 2)));') && out[0].content.includes('"raises X"'));
  // Ещё виды объявлений: стрелка на следующей строке, значение по умолчанию, int?, params, перегрузки;
  // без теста - чужие виды параметров, ref/out, без класса, незакрытое тело, нечистые.
  const more = [
    'public static int Free(int a) { return a; }',
    'public struct V {',
    '  public static int Neg(int a)',
    '      => -a;',
    '  public static int Pow(int a, int b = 2) { return a * b; }',
    '  public static int Pow(int a, double b) { return a; }',
    '  public static int Pow(int a, string b) { return a; }',
    '  public static int Opt(int? a) { return a ?? 0; }',
    '  public static int Sum(params int[] xs) { return xs.Length; }',
    '  public static int Lst(List<int> xs) { return 0; }',
    '  public static int Many(int a, int b, int c, int d, int e, int f) { return a; }',
    '  public static int Out(out int a) { a = 1; return 1; }',
    '  public static int Rnd(int a) { return new Random(a).Next(); }',
    '  public static int Words(string s) { return s == "x // y" ? 7 : 1000000000; }',
    '  public static int Open(int a) {',
  ].join('\n');
  const mm = cs.methods(more);
  assert.deepStrictEqual(mm.map((m) => [m.name, m.kinds.join(','), m.start, m.end]), [['Neg', 'int', 3, 4], ['Pow', 'int,int', 5, 5], ['Pow', 'int,double', 6, 6], ['Pow', 'int,string', 7, 7], ['Opt', 'int', 8, 8], ['Sum', 'int[]', 9, 9], ['Words', 'string', 14, 14]]);
  assert.deepStrictEqual([mm[6].strs, mm[6].ints], [['x // y'], [7]]);
  const pw = mm.filter((m) => m.name === 'Pow').map((m) => Object.assign({ full: 'V', pair: { testDir: 'T' }, cases: [{ args: '1, 2', expect: 'ok', value: '2' }] }, m));
  pw.push(Object.assign({}, pw[0], { start: 40 }));
  assert.deepStrictEqual(cs.files(pw, new Map(), '')[0].tests.map((x) => x.id.split('.').pop()), ['Pow_2_5', 'Pow_2_6', 'Pow_2_7', 'Pow_2_40']);
  const read2 = (f) => ({
    'L/L.csproj': '<Project><PropertyGroup><AssemblyName>Core.Lib</AssemblyName></PropertyGroup></Project>',
    'T/T.csproj': '<Project><PropertyGroup><TargetFrameworks>net6.0;net8.0</TargetFrameworks></PropertyGroup><ItemGroup><PackageReference Include="xunit" /><ProjectReference Include="../L/L.csproj" /><ProjectReference Include="../Gone/Gone.csproj" /></ItemGroup></Project>',
    'U/U.csproj': '<Project><ItemGroup><PackageReference Include="NUnit" /><ProjectReference Include="../L/L.csproj" /></ItemGroup></Project>',
  })[f];
  assert.deepStrictEqual(cs.pairs(['L/L.csproj', 'T/T.csproj', 'U/U.csproj'], read2).map((p) => [p.test, p.asm, p.tfm]), [['T/T.csproj', 'Core.Lib', 'net6.0']]);
});

test('JS: how a file is loaded and which files are tried', () => {
  assert.strictEqual(js.modeOf('a.mjs', '', false), 'esm');
  assert.strictEqual(js.modeOf('a.cjs', 'export x', true), 'cjs');
  assert.strictEqual(js.modeOf('a.js', 'export function f() {}', false), 'esm');
  assert.strictEqual(js.modeOf('a.js', 'module.exports = {}', true), 'cjs');
  assert.strictEqual(js.modeOf('a.js', 'function f() {}', false), 'script');
  assert.strictEqual(js.modeOf('a.js', 'function f() {}', true), 'esm');
  const files = ['src/core/a.js', 'tests/a.test.js', 'node_modules/x/i.js', 'web/app.min.js', 'src/ui/b.js', 'tools/c.js', 'src/main.js', 'src/e.js'];
  const read = (f) => ({ 'src/e.js': "require('electron'); function f() {}", 'package.json': '{}' }[f] || 'function f(x) { return x; }');
  assert.deepStrictEqual(js.sources(files, read).map((s) => s.file), ['src/core/a.js', 'src/ui/b.js']);
});

test('Python: module names and which files are tried', () => {
  assert.strictEqual(py.moduleName('src/pkg/mod.py'), 'pkg.mod');
  assert.strictEqual(py.moduleName('core/calc.py'), 'core.calc');
  assert.strictEqual(py.moduleName('my-app/x.py'), null);
  const files = ['core/calc.py', 'app.py', 'tests/test_a.py', 'ui/win.py', 'setup.py', 'core/__init__.py', 'lib/noop.py', 'scripts/s.py'];
  const read = (f) => ({ 'ui/win.py': 'from PySide6 import QtWidgets\ndef f(x):\n    return x\n', 'lib/noop.py': 'X = 1\n' }[f] || 'def f(x):\n    return x\n');
  assert.deepStrictEqual(py.modules(files, read).map((m) => m.module), ['core.calc', 'app']);
});

// ---------- сквозной прогон ----------
const PY_FIX = {
  'core/calc.py': [
    '"""Sample."""', 'LIMIT = 10', '', '',
    'def clamp(x: int, lo: int, hi: int) -> int:', '    if x < lo:', '        return lo', '    if x > hi:', '        return hi', '    return x', '', '',
    'def grade(score):', '    if score >= 90:', '        return "A"', '    elif score >= 75:', '        return "B"', '    return "C"', '', '',
    'def half(n: int) -> int:', '    if n == 0:', '        raise ValueError("zero")', '    return n // 2', '', '',
    'def save(path: str):', '    with open(path, "w") as f:', '        f.write("x")', '', '',
    'def same(s: str) -> str:', '    return s', '', '',
    '# no hint: a number passes by untouched, so the kind is text', 'def shout(v):', '    if isinstance(v, str) and len(v) < 4:', '        return v + "!"', '    return v', '',
  ].join('\n'),
  'core/script.py': 'print("work on import")\n\ndef f(x):\n    return x + 1\n',
  'tests/test_a.py': 'def test_x():\n    assert True\n',
};

function pythonOk() {
  return spawnSync('python', ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8', windowsHide: true }).stdout.trim() === '3';
}

test('end to end, Python: kept tests pass, each catches a mutant, file is the same twice, project untouched', { skip: !pythonOk() && 'no python' }, async () => {
  const dir = tmpDir('ps-gen-py-');
  try {
    writeFiles(dir, PY_FIX);
    const before = treeHash(dir);
    const steps = [];
    const r1 = await gen.generate(dir, { langs: ['python'], python: 'python', onProgress: (s) => steps.push(s) });
    const r2 = await gen.generate(dir, { langs: ['python'], python: 'python' });
    assert.strictEqual(treeHash(dir), before, 'the project is only read');
    const l = r1.langs[0];
    assert.strictEqual(l.lang, 'python');
    assert.deepStrictEqual(l.kept.map((k) => k.target).sort(), ['core/calc.py: clamp', 'core/calc.py: grade', 'core/calc.py: half', 'core/calc.py: shout']);
    assert.ok(l.kept.every((k) => k.kills.length >= 1));
    // Длины на границе: строка длиной ровно 4 (число из тела) ловит и `<` -> `<=`, и `4` -> `5`.
    const shoutLine = PY_FIX['core/calc.py'].split('\n').findIndex((x) => x.includes('len(v) < 4')) + 1;
    const shoutKills = l.kept.find((k) => k.target === 'core/calc.py: shout').kills.filter((x) => x.line === shoutLine).map((x) => x.desc);
    assert.ok(shoutKills.includes('< -> <=') && shoutKills.includes('4 -> 5'), JSON.stringify(shoutKills));
    const why = Object.fromEntries(l.dropped.map((d) => [(d.test || d.target).split(/::|: /).pop(), d.why]));
    assert.strictEqual(why.test_same, 'catches-nothing');
    assert.strictEqual(why.save, 'input/output, time or randomness in the body');
    assert.ok(l.skipped.some((s) => s.file === 'core/script.py' && /on import/.test(s.why)), 'a module that works on import is not imported');
    assert.deepStrictEqual(r2.files, r1.files, 'two runs - the same test file');
    assert.ok(steps.includes('gen.python.probe') && steps.some((s) => /^gen\.python\.mutant \d+\/\d+$/.test(s)));
    // the patch applied to the project: the new tests pass with unittest
    writeFiles(dir, Object.fromEntries(r1.files.map((f) => [f.path, f.content])));
    const u = spawnSync('python', ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_score_gen_*.py'], { cwd: dir, encoding: 'utf8', windowsHide: true });
    assert.strictEqual(u.status, 0, u.stderr);
    assert.match(r1.patch, /^diff --git a\/tests\/test_score_gen_core_calc\.py/m);
  } finally { rm(dir); }
});

test('end to end, JS: module and page script; a broken file and an impure function get no test', async () => {
  const dir = tmpDir('ps-gen-js-');
  try {
    writeFiles(dir, {
      'package.json': '{"name":"fx"}',
      'src/core/calc.js': "'use strict';\nfunction grade(score) {\n  return score >= 90 ? 'A' : score >= 75 ? 'B' : 'C';\n}\nfunction now() { return Date.now(); }\nmodule.exports = { grade, now };\n",
      'web/game.js': "function levelFor(points) {\n  if (points >= 300) return 2;\n  return 1;\n}\ndocument.getElementById('x').addEventListener('click', () => {});\n",
      'src/core/broken.js': 'module.exports = {; function',
      'src/core/sq.js': 'module.exports = function sq(n) {\n  return n * n + 1;\n};\n',
      'src/core/util.js': 'module.exports = {\n  util: {\n    half(n) {\n      return n / 2 + 3;\n    },\n  },\n};\n',
      'src/core/fmt.mjs': "export function pad(s) {\n  return s.length < 4 ? s + '!' : s;\n}\n",
      'src/core/spin.js': 'function spin(n) {\n  while (n > -1e9) { n += 0; }\n  return n;\n}\nfunction inc(n) {\n  return n + 10;\n}\nmodule.exports = { inc, spin };\n',
    });
    const r = await gen.generate(dir, { langs: ['js'], probeTimeout: 4000 });
    const l = r.langs[0];
    assert.deepStrictEqual(l.kept.map((k) => k.target).sort(), ['src/core/calc.js: grade', 'src/core/fmt.mjs: pad', 'src/core/spin.js: inc', 'src/core/sq.js: (module)', 'src/core/util.js: util.half', 'web/game.js: levelFor']);
    assert.ok(l.dropped.some((d) => d.target === 'src/core/spin.js: spin' && d.why === 'hangs or too slow'), JSON.stringify(l.dropped));
    assert.ok(r.files.some((f) => f.path === 'tests/score-gen/src_core_fmt.test.mjs'));
    const padKills = l.kept.find((k) => k.target === 'src/core/fmt.mjs: pad').kills.filter((x) => x.line === 2).map((x) => x.desc);
    assert.ok(padKills.includes('< -> <=') && padKills.includes('4 -> 5'), `length at the boundary: ${JSON.stringify(padKills)}`);
    assert.ok(l.dropped.some((d) => /now$/.test(d.target) && /time or randomness/.test(d.why)));
    assert.ok(l.skipped.some((s) => s.file === 'src/core/broken.js'));
    writeFiles(dir, Object.fromEntries(r.files.map((f) => [f.path, f.content])));
    const env = Object.assign({}, process.env);
    delete env.NODE_TEST_CONTEXT;
    const t = spawnSync(process.execPath, ['--test', 'tests/score-gen/*.test.*'], { cwd: dir, encoding: 'utf8', windowsHide: true, env });
    assert.strictEqual(t.status, 0, t.stdout + t.stderr);
  } finally { rm(dir); }
});

test('end to end: no languages, cancelled run, probe errors and a failed build are reported, not thrown', async () => {
  const dir = tmpDir('ps-gen-none-');
  try {
    writeFiles(dir, { 'README.md': '# x\n' });
    const r = await gen.generate(dir);
    assert.deepStrictEqual([r.langs.length, r.written, r.kept, r.patch], [0, 0, 0, '']);
    writeFiles(dir, { 'core/a.py': 'def f(x):\n    return x + 1\n' });
    const ac = new AbortController();
    ac.abort();
    const c = await gen.generate(dir, { signal: ac.signal });
    assert.strictEqual(c.langs.length, 0);
    const noPy = await gen.generate(dir, { langs: ['python'], python: path.join(dir, 'no-such-python.exe') });
    assert.deepStrictEqual(noPy.langs[0].notes, ['no-python']);
    const fake = { lang: 'fake', mutLang: 'python', found: () => true, prepare: async () => ({ error: 'build-failed' }) };
    const b = await gen.generateLang(dir, fake, {}, { files: ['core/a.py'], read: () => '' });
    assert.deepStrictEqual(b.notes, ['build-failed']);
    const empty = await gen.generateLang(dir, { lang: 'fake', probe: async () => ({ targets: [], dropped: [{ file: 'a', name: 'f', why: 'x' }] }) }, {}, { files: [], read: () => '' });
    assert.deepStrictEqual([empty.notes, empty.dropped], [['no-targets'], [{ target: 'a: f', why: 'x' }]]);
    assert.match(gen.killNote(['k1', 'k2', 'k3', 'k4'], new Map([1, 2, 3, 4].map((i) => [`k${i}`, { line: i, desc: '< -> <=' }]))), /^catches 4 mutants: line 1 `< -> <=`.*, \.\.\.$/);
  } finally { rm(dir); }
});

test('JS probe: parameters, kinds, reasons to give no test, cases deterministic and unique', () => {
  const P = require('../../src/core/gen/js/probe');
  assert.deepStrictEqual(P.params('function f(a, b = 2) { return a; }'), [{ name: 'a', def: undefined }, { name: 'b', def: '2' }]);
  assert.deepStrictEqual(P.params('x => x * 2'), [{ name: 'x', def: undefined }]);
  assert.deepStrictEqual(P.params('async (a) => a'), [{ name: 'a', def: undefined }]);
  assert.deepStrictEqual(P.params('grade(score) { return 1; }'), [{ name: 'score', def: undefined }]);
  assert.deepStrictEqual(P.params('function () { return 1; }'), []);
  assert.strictEqual(P.params('function ({ a }) {}'), null);
  assert.strictEqual(P.params('(a, ...rest) => a'), null);
  assert.strictEqual(P.params('1 + 2'), null);
  const kinds = [['true', 'bool'], ['-3', 'int'], ['.5', 'float'], ["'x'", 'str'], ['[1]', 'list'], ['{}', 'obj'], ['foo()', 'guess']].map(([def]) => P.kindOf({ name: 'q', def }));
  assert.deepStrictEqual(kinds, ['bool', 'int', 'float', 'str', 'list', 'obj', 'guess']);
  assert.deepStrictEqual(['count', 'ratio', 'userName', 'isOpen', 'items', 'words', 'opts', 'zzz', 'rowCount', 'valid', 'nameList', 'gameState'].map((name) => P.kindOf({ name })),
    ['int', 'float', 'str', 'bool', 'list', 'list_str', 'obj', 'guess', 'int', 'guess', 'list', 'obj']);
  const c = P.constants("if (n > 10 && r < 0.5 && s === 'go' && t !== 'a\\\\b') return 2e12; // 99");
  assert.deepStrictEqual([c.int.slice(0, 3), c.float.includes(0.5), c.str, c.int.includes(99)], [[9, 10, 11], true, ['go'], false]);
  assert.ok(P.valuesOf('list', c).some((v) => Array.isArray(v) && v.includes(10)));
  assert.ok(P.valuesOf('list_str', c).some((v) => Array.isArray(v) && v[0] === 'go'));
  fc.assert(fc.property(fc.array(fc.constantFrom('int', 'float', 'str', 'bool', 'list', 'obj'), { minLength: 1, maxLength: 4 }), fc.integer({ min: 0, max: 1e6 }), (ks, seed) => {
    const a = P.casesFor(ks, seed, 60, c);
    assert.deepStrictEqual(a, P.casesFor(ks, seed, 60, c));
    assert.ok(a.length <= 60 && new Set(a.map((x) => lit.src(x))).size === a.length && a.every((x) => x.length === ks.length));
  }), { numRuns: 100, seed: 20261213 });
  // Почему функция осталась без теста.
  const why = (fn, owner = { f: fn }) => P.probeFunction(owner, 'f', fn, 1)[1];
  let counter = 0;
  const reasons = [
    [class A {}, 'class or native'],
    [Math.max, 'class or native'],
    [function f(n) { return n + Math.random(); }, 'input/output, time or randomness in the body'],
    [function f({ a }) { return a; }, 'destructured or rest parameters'],
    [function f() { return 1; }, 'no parameters'],
    [function f(a, b, c, d, e, g) { return a + b + c + d + e + g; }, 'more than 5 parameters'],
    [function f(n) { throw new TypeError(String(n)); }, 'parameter type not found'],
    [function f(n) { throw new P.Blocked(String(n)); }, 'parameter type not found'],
    [function f(n) { return Promise.resolve(n); }, 'parameter type not found'],
    [function f(n) { counter += 1; return n + counter; }, 'not deterministic'],
    [function f(n) { return () => n; }, 'no plain answers'],
  ];
  for (const [fn, want] of reasons) assert.strictEqual(why(fn), want, String(fn));
  const [res] = P.probeFunction({ f: (n) => (n > 3 ? 'big' : n * 2) }, 'f', (n) => (n > 3 ? 'big' : n * 2), 7);
  // Вид - тот, где ответов больше всего: дробные числа дают и «big», и разные удвоения.
  assert.deepStrictEqual([res.params, res.kinds], [['n'], ['float']]);
  assert.ok(res.cases.some((x) => x.args === '[3]' && x.value === '6') && res.cases.some((x) => x.value === '"big"'));
  // Функция пропускает чужой вид мимо веток («вход как есть» весит половину): вид - текст, не число.
  const pass = (v) => (v.length < 4 ? `${v}!` : v);
  assert.deepStrictEqual(P.probeFunction({ f: pass }, 'f', pass, 7)[0].kinds, ['str']);
  const [raises] = P.probeFunction({ f: (s) => s.toUpperCase() }, 'f', (s) => s.toUpperCase(), 7);
  assert.ok(raises.cases.every((x) => x.expect === 'ok') && raises.kinds[0] === 'str');
  const neg = (n) => { if (n < 0) throw new RangeError('neg'); return n * 2; };
  const [bad] = P.probeFunction({ f: neg }, 'f', neg, 7);
  assert.ok(bad.cases.some((x) => x.expect === 'raises' && x.value === 'RangeError'));
  assert.deepStrictEqual(P.call({ f: () => { throw new P.Blocked('x'); } }, 'f', [])[0], ['blocked', null]);
  assert.deepStrictEqual(P.call({ f: async () => 1 }, 'f', [])[0], ['async', null]);
  // Где функция в файле и что собирается из модуля.
  assert.deepStrictEqual(P.lines('a\nfunction g() {\n  return 1;\n}\n', 'function g() {\n  return 1;\n}'), { start: 2, end: 4 });
  assert.strictEqual(P.lines('x', 'function h() {}'), null);
  const mod = { b() { return 1; }, a: { c(n) { return n; }, deep: { d() { return 2; } } }, arr: [() => 1], get boom() { throw new Error('x'); }, plain: Object.create(null) };
  mod.plain.e = (n) => n;
  const found = [];
  P.collect(mod, '', 0, found);
  assert.deepStrictEqual(found.map((f) => (f.owner ? `${f.owner}.${f.name}` : f.name)), ['a.c', 'b', 'plain.e']);
  P.collect(null, '', 0, found);
  assert.strictEqual(found.length, 3);
});

test('branch: every git step that fails is named, nothing half-made is reported as done', () => {
  const dir = tmpDir('ps-gen-gitfail-');
  try {
    fs.mkdirSync(path.join(dir, '.git'));
    const steps = ['rev-parse --verify HEAD', 'read-tree', 'hash-object', 'update-index', 'write-tree', 'commit-tree', 'update-ref'];
    const errors = ['no-head', 'read-tree', 'hash-object', 'update-index', 'write-tree', 'commit-tree', 'update-ref'];
    steps.forEach((step, i) => {
      const runSync = (cmd, args) => {
        const line = args.filter((a) => !a.startsWith('user.')).join(' ');
        if (line.includes(step)) return { code: 1, stdout: '', stderr: 'x' };
        if (line.includes('--quiet')) return { code: 1, stdout: '', stderr: '' };   // ветки нет
        if (line.startsWith('config')) return { code: i % 2, stdout: 'Name\n', stderr: '' };
        return { code: 0, stdout: 'abc123\n', stderr: '' };
      };
      assert.deepStrictEqual(toBranch(dir, [{ path: 'a\\b.py', content: 'x' }], { runSync }), { ok: false, error: errors[i] });
    });
    const ok = toBranch(dir, [{ path: 'a.py', content: 'x' }], { runSync: (cmd, args) => (args.includes('--quiet') ? { code: 1 } : { code: 0, stdout: 'abc123\n' }) });
    assert.deepStrictEqual([ok.ok, ok.commit], [true, 'abc123']);
    const taken = toBranch(dir, [], { runSync: () => ({ code: 0, stdout: 'abc\n' }) });
    assert.deepStrictEqual(taken, { ok: false, error: 'branch-exists' });
  } finally { rm(dir); }
});

// ---------- Lua и C# без lupa и dotnet: двойники харнесса и dotnet ----------
// Двойник считает выражение после return настоящим JS - мутант в файле копии меняет ответ так же,
// как изменил бы его в игре или в .NET. Так проверяется весь конвейер: пробник, черновик, два
// прогона, мутанты, отбор, итоговые файлы.
const exprOf = (text) => {
  const m = String(text).match(/return ([^;\n]+);?\s*\n/);
  try { return new Function('n', `return (${m[1]});`); } catch { return null; }
};
const ok = (stdout, code = 0) => ({ code, stdout, stderr: '' });

function fakeHarness(o = {}) {
  return async (cmd, args) => {
    if (o.noPython) return { code: null, stdout: '', stderr: '', error: 'ENOENT' };
    const [, modDir, scen] = args;
    if (path.basename(scen).startsWith('psgen-probe-')) {
      if (o.noLupa) return { code: 1, stdout: '', stderr: "ModuleNotFoundError: No module named 'lupa'" };
      const cases = [-2, 0, 3, 10].map((n) => `PSGEN\tcase\tdouble\t{${n}}\tok {${n * 2 + 1}}`);
      return ok([...cases, 'PSGEN\tfn\tdouble\t1\t3\tn\tnum', 'PSGEN\tdrop\tnoisy\t5\t7\tengine noise', 'PSGEN\tdone', ...cases, 'PSGEN\tdone'].join('\n'));
    }
    const src = fs.readFileSync(path.join(modDir, 'main.lua'), 'utf8');
    const f = exprOf(src);
    if (!f) return { code: 1, stdout: '', stderr: 'syntax error' };
    // Движок ругается на вычитание (как на неизвестный вызов): проверок не провалено, но прогон красный.
    if (/ - /.test(src)) return ok('RESULT: 0 failed', 1);
    const out = [];
    for (const m of fs.readFileSync(scen, 'utf8').matchAll(/^law\("(\w+)", \{(-?\d+)\}, 1, "ok \{(-?\d+)\}"\)$/gm)) {
      if (String(f(Number(m[2]))) !== m[3]) out.push(`FAIL score-gen ${m[1]}: {${m[2]}}`);
    }
    const failed = out.length;
    out.push(`RESULT: ${failed} failed`);
    return ok(out.join('\n'), failed ? 1 : 0);
  };
}

const LUA_FIX = {
  '_shared/harness/run.py': '# the real one runs Lua 5.1 through lupa\n',
  'Mod1/mod/main.lua': 'local function double(n)\n\treturn n * 2 + 1\nend\n',
  'Mod1/mod/info.txt': 'name = Mod1\n',
};

test('end to end, Lua (harness double): law file per mod, kept function catches mutants; no Python and no lupa are notes', async () => {
  const dir = tmpDir('ps-gen-lua-');
  try {
    writeFiles(dir, LUA_FIX);
    const before = treeHash(dir);
    const r = await gen.generate(dir, { langs: ['lua'], runAsync: fakeHarness(), python: 'python' });
    const l = r.langs[0];
    assert.strictEqual(l.lang, 'lua');
    assert.deepStrictEqual(l.kept.map((k) => [k.file, k.target]), [['Mod1/tests/score_gen_law.lua', 'Mod1/mod/main.lua: double']]);
    assert.ok(l.mutants.total >= 3 && l.mutants.caught === l.mutants.total, JSON.stringify(l.mutants));
    assert.deepStrictEqual(l.dropped, [{ target: 'Mod1/mod/main.lua: noisy', why: 'engine noise' }]);
    assert.match(r.files[0].content, /^law\("double", \{3\}, 1, "ok \{7\}"\)$/m);
    assert.match(r.files[0].content, /^-- {3}double: catches \d+ mutants?: line 2 /m);
    assert.strictEqual(treeHash(dir), before);
    const again = await gen.generate(dir, { langs: ['lua'], runAsync: fakeHarness(), python: 'python' });
    assert.strictEqual(again.patch, r.patch);
    assert.deepStrictEqual((await gen.generate(dir, { langs: ['lua'], runAsync: fakeHarness({ noPython: true }) })).langs[0].notes, ['no-python']);
    const nl = (await gen.generate(dir, { langs: ['lua'], runAsync: fakeHarness({ noLupa: true }) })).langs[0];
    assert.deepStrictEqual([nl.notes, nl.skipped], [['no-targets'], [{ file: 'Mod1/mod/main.lua', why: 'no lupa in the project Python' }]]);
  } finally { rm(dir); }
});

function fakeDotnet(o = {}) {
  let probeRuns = 0;
  return async (cmd, args) => {
    assert.strictEqual(cmd, 'dotnet');
    if (o.noDotnet) return { code: null, stdout: '', stderr: '', error: 'ENOENT' };
    if (args[0] === 'build') {
      if (o.buildFails && /Tests\.csproj$/.test(args[1])) return ok('error CS1002', 1);
      if (o.probeBuildFails && /psgen-probe\.csproj$/.test(args[1])) return ok('error', 1);
      return ok('');
    }
    if (/psgen-probe\.dll$/.test(args[0])) {
      probeRuns += 1;
      const specs = JSON.parse(fs.readFileSync(args[1], 'utf8'));
      const L = [];
      for (const sp of specs) {
        L.push(JSON.stringify({ start_probe: sp.id }));
        if (sp.name === 'Slow') return ok(L.join('\n'), 1);   // завис или упал на нём
        if (sp.name === 'Rnd') { L.push(JSON.stringify({ id: sp.id, dropped: 'not deterministic' })); continue; }
        L.push(JSON.stringify({ id: sp.id, full: 'Demo.MathX', cases: [-2, 0, 3, 10].map((n) => ({ args: String(n), expect: 'ok', value: String(n * 2 + 1) })) }));
      }
      L.push(JSON.stringify({ done: true }));
      return ok(L.join('\n'));
    }
    if (args[0] === 'test') {
      if (o.noTrx) return ok('build failed', 1);
      const testDir = path.dirname(args[1]);
      const f = exprOf(fs.readFileSync(path.join(testDir, '..', 'Lib', 'MathX.cs'), 'utf8'));
      const res = [];
      const gdir = path.join(testDir, 'ScoreGen');
      for (const file of fs.existsSync(gdir) ? fs.readdirSync(gdir) : []) {
        const text = fs.readFileSync(path.join(gdir, file), 'utf8');
        const cls = path.basename(file, '.cs');
        for (const m of text.matchAll(/public void (\w+)\(\)\s*\{([\s\S]*?)\n {8}\}/g)) {
          let pass = !!f;
          for (const a of m[2].matchAll(/Assert\.Equal\(\(object\)\((-?\d+)\), Call\(\(\) => Demo\.MathX\.\w+\((-?\d+)\)\)\);/g)) if (!f || String(f(Number(a[2]))) !== a[1]) pass = false;
          res.push(`<UnitTestResult testName="ProjectScore.Generated.${cls}.${m[1]}" outcome="${pass ? 'Passed' : 'Failed'}" />`);
        }
      }
      const trxDir = args[args.indexOf('--results-directory') + 1];
      const name = args[args.indexOf('--logger') + 1].replace(/^trx;LogFileName=/, '');
      fs.mkdirSync(trxDir, { recursive: true });
      fs.writeFileSync(path.join(trxDir, name), `<TestRun><Results>${res.join('')}</Results></TestRun>`);
      return ok('', res.some((x) => x.includes('Failed')) ? 1 : 0);
    }
    throw new Error(`unexpected dotnet ${args.join(' ')}`);
  };
}

const CS_FIX = {
  'Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n',
  'Lib/MathX.cs': 'namespace Demo\n{\n    public static class MathX\n    {\n        public static int Twice(int n)\n        {\n            return n * 2 + 1;\n        }\n\n        public static int Slow(int n)\n        {\n            while (n > 0) { }\n            return n;\n        }\n\n        public static int Rnd(int n)\n        {\n            return n;\n        }\n    }\n}\n',
  'Tests/Tests.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="xunit" Version="2.9.2" />\n    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n  </ItemGroup>\n</Project>\n',
};

test('end to end, C# (dotnet double): xUnit class in ScoreGen, hung and random methods dropped; build problems are notes', async () => {
  const dir = tmpDir('ps-gen-cs-');
  try {
    writeFiles(dir, CS_FIX);
    const before = treeHash(dir);
    const r = await gen.generate(dir, { langs: ['csharp'], runAsync: fakeDotnet() });
    const c = r.langs[0];
    assert.deepStrictEqual(c.kept.map((k) => [k.file, k.target]), [['Tests/ScoreGen/ScoreGen_MathX.cs', 'Lib/MathX.cs: MathX.Twice']]);
    assert.ok(c.mutants.caught > 0 && c.mutants.caught === c.mutants.total, JSON.stringify(c.mutants));
    assert.deepStrictEqual(c.dropped.map((d) => d.why).sort(), ['hangs or crashes', 'not deterministic']);
    assert.match(r.files[0].content, /Assert\.Equal\(\(object\)\(7\), Call\(\(\) => Demo\.MathX\.Twice\(3\)\)\);/);
    assert.strictEqual(treeHash(dir), before);
    const note = async (o) => (await gen.generate(dir, { langs: ['csharp'], runAsync: fakeDotnet(o) })).langs[0];
    assert.deepStrictEqual((await note({ noDotnet: true })).notes, ['no-dotnet']);
    assert.deepStrictEqual((await note({ buildFails: true })).notes, ['build-failed']);
    assert.deepStrictEqual((await note({ noTrx: true })).notes, ['build-failed']);
    const pb = await note({ probeBuildFails: true });
    assert.deepStrictEqual([pb.notes, pb.skipped], [['no-targets'], [{ file: 'Lib/Lib.csproj', why: 'probe build failed' }]]);
  } finally { rm(dir); }
});

// ---------- консоль и сервер ----------
test('console: --write-tests prints per language, writes the patch file; a missing folder is code 2', { skip: !pythonOk() && 'no python' }, async () => {
  const { main, parseArgs } = require('../../src/cli');
  assert.deepStrictEqual(parseArgs(['x', '--write-tests', '--langs', 'python,js', '--patch', 'p']).langs, ['python', 'js']);
  const dir = tmpDir('ps-gen-cli-');
  try {
    writeFiles(dir, { 'core/a.py': 'def f(n: int) -> int:\n    return n * 2 if n > 3 else n\n' });
    let out = '';
    const patch = path.join(dir, '..', `${path.basename(dir)}.patch`);
    const r = await main([dir, '--write-tests', '--patch', patch, '--lang', 'en'], { out: (s) => { out += s; }, err: () => {} });
    assert.strictEqual(r.code, 0);
    assert.match(out, /^python: 1 written, 1 kept, \d+ of \d+ mutants caught\n {2}core\/a\.py: f: \d+ mutants\npatch: /);
    assert.strictEqual(fs.readFileSync(patch, 'utf8'), r.gen.patch);
    fs.unlinkSync(patch);
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    fs.writeFileSync(path.join(empty, 'readme.txt'), 'x');
    let j = '';
    await main([empty, '--write-tests', '--json'], { out: (s) => { j += s; }, err: () => {} });
    assert.deepStrictEqual(JSON.parse(j).langs, []);
    let none = '';
    await main([empty, '--write-tests'], { out: (s) => { none += s; }, err: () => {} });
    assert.match(none, /нет кода/);
    assert.strictEqual((await main([path.join(dir, 'nope'), '--write-tests'], { out: () => {}, err: () => {} })).code, 2);
  } finally { rm(dir); }
});

test('server: /api/gen job, patch download, branch by button; unknown job 404; patch is GET, branch is POST', { skip: !pythonOk() && 'no python' }, async () => {
  const http = require('http');
  const { start } = require('../../src/server/server');
  const { QUIET } = require('./helpers');
  const req = (port, method, url, body) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: Object.assign({ Host: `127.0.0.1:${port}` }, body ? { 'Content-Type': Buffer.isBuffer(body) ? 'application/zip' : 'application/json' } : {}) }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => { const text = Buffer.concat(parts).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* текст */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject);
    if (body) r.write(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    r.end();
  });
  const root = tmpDir('ps-gen-srv-');
  const proj = path.join(root, 'proj');
  writeFiles(proj, { 'core/a.py': 'def f(n: int) -> int:\n    return n * 2 if n > 3 else n\n' });
  git(proj, 'init', '-q', '-b', 'main');
  git(proj, 'add', '-A');
  git(proj, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  const server = await start({ port: 0, projectsRoot: root, owners: [], skip: [], catalogFile: null, installAllFile: null, ...QUIET, python: 'python' });
  const port = server.address().port;
  try {
    assert.strictEqual((await req(port, 'POST', '/api/gen', { path: path.join(root, 'nope') })).status, 404);
    // Код из ZIP чужой: писать к нему тесты (а значит, запускать его) - только с confirm.
    const importer = require('../../src/core/importer');
    const zsrc = path.join(root, 'zsrc');
    writeFiles(zsrc, { 'Z/a.py': 'def f(n):\n    return n\n' });
    spawnSync(importer.tarExe(), ['-a', '-c', '-f', path.join(root, 'Z.zip'), '-C', zsrc, 'Z'], { windowsHide: true });
    const up = await req(port, 'POST', '/api/import-zip?name=Z.zip', fs.readFileSync(path.join(root, 'Z.zip')));
    assert.strictEqual(up.status, 200);
    assert.strictEqual((await req(port, 'POST', '/api/gen', { path: up.json.path })).status, 409);
    const r = await req(port, 'POST', '/api/gen', { path: proj, langs: ['python', 'cobol'] });
    assert.strictEqual(r.status, 202);
    assert.strictEqual((await req(port, 'GET', `/api/gen/patch?job=${r.json.id}`)).status, 404, 'not done yet or no result');
    let job;
    for (let i = 0; i < 600; i++) {
      job = (await req(port, 'GET', `/api/jobs/${r.json.id}`)).json;
      if (job.status !== 'queued' && job.status !== 'running') break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    assert.strictEqual(job.status, 'done', job.error);
    assert.strictEqual(job.result.kept, 1);
    const p = await req(port, 'GET', `/api/gen/patch?job=${r.json.id}`);
    assert.strictEqual(p.status, 200);
    assert.match(p.headers['content-disposition'], /attachment; filename="proj-score-tests\.patch"/);
    assert.strictEqual(p.text, job.result.patch);
    assert.strictEqual((await req(port, 'POST', `/api/gen/patch?job=${r.json.id}`, {})).status, 405);
    assert.strictEqual((await req(port, 'POST', '/api/gen/branch', { job: 'j999' })).status, 404);
    const b = await req(port, 'POST', '/api/gen/branch', { job: r.json.id });
    assert.strictEqual(b.status, 200);
    assert.ok(b.json.ok && /^tests\/score-\d{4}-\d{2}-\d{2}$/.test(b.json.branch), JSON.stringify(b.json));
    assert.match(git(proj, 'ls-tree', '-r', '--name-only', b.json.branch), /tests\/test_score_gen_core_a\.py/);
    assert.strictEqual(git(proj, 'status', '--porcelain'), '');
  } finally {
    await new Promise((ok) => server.close(ok));
    rm(root);
  }
});
