'use strict';
// П-725: ветки генератора тестов, до которых не доходят сквозные прогоны: конвейер на языке-двойнике
// (отмена посреди мутантов, ошибка прогона мутанта, тест, упавший на итоговом прогоне), ошибки и
// тайм-ауты запусков у каждого языка, повтор пробника после зависания, края маски мутантов.
// Всё на двойниках запуска: без node-пробника, Python, lupa и dotnet, быстро и без окон.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const gen = require('../../src/core/gen');
const { mutate, codeMask, skipLine, rulesFor } = require('../../src/core/gen/mutants');
const sel = require('../../src/core/gen/select');
const { makePatch } = require('../../src/core/gen/patch');
const py = require('../../src/core/gen/python');
const js = require('../../src/core/gen/javascript');
const lua = require('../../src/core/gen/lua');
const cs = require('../../src/core/gen/csharp');
const { tmpDir, rm, writeFiles, treeHash, QUIET } = require('./helpers');
const { spawnSync } = require('child_process');

const RUNS = { numRuns: 150, seed: 20261213 };
const SRC = 'def f(n):\n    return n + 1 if n > 2 else n\n';

// ---------- конвейер на языке-двойнике ----------
// Тест A ловит любого мутанта, B не ловит ничего, C нестабилен (второй прогон красный).
// o.mutantError - прогон мутанта не запустился; o.finalFail - итоговый прогон красный;
// o.abortAfter - отмена после стольких мутантов.
function fakeLang(o = {}) {
  const calls = { runs: 0, after: [], ran: [] };
  const T = (name, extra = {}) => Object.assign({ file: 'core/a.py', name, start: 1, end: 2, cases: [{}] }, extra);
  const targets = [T('A', { cls: 'K' }), T('B', { label: 'b-label' }), T('C')];
  const mod = {
    lang: 'fake',
    mutLang: 'python',
    probe: async () => ({ targets, dropped: [{ file: 'core/a.py', name: 'Z', why: 'no plain answers' }] }),
    files: (list, notes) => [{
      path: 'tests/test_fake.py',
      content: `${list.map((t) => `${t.name}:${notes.get(`tests/test_fake.py::${t.name}`) || ''}`).join('\n')}\n`,
      tests: list.map((t) => ({ id: `tests/test_fake.py::${t.name}`, target: t })),
    }],
    afterMutate: async (ctx, m) => {
      calls.after.push(m ? m.desc : null);
      if (m && o.abort && calls.after.filter(Boolean).length >= o.abortAfter) o.abort.abort();
    },
    runTests: async (ctx, paths) => {
      calls.runs += 1;
      calls.ran.push(paths.slice());
      const code = fs.readFileSync(path.join(ctx.dir, 'core/a.py'), 'utf8');
      const tests = fs.readFileSync(path.join(ctx.dir, 'tests/test_fake.py'), 'utf8');
      const mutated = code !== SRC;
      const final = /catches/.test(tests);
      if (mutated && o.mutantError) return { results: new Map(), loadErrors: ['tests/test_fake.py'], error: 'ENOENT' };   // упал на полпути
      const res = new Map();
      for (const name of tests.split('\n').filter(Boolean).map((l) => l.split(':')[0])) {
        let s = 'pass';
        if (name === 'A' && (mutated || (final && o.finalFail))) s = 'fail';
        if (name === 'C' && calls.runs === 2) s = 'fail';
        res.set(`tests/test_fake.py::${name}`, s);
      }
      return { results: res, loadErrors: [] };
    },
  };
  return { mod, calls };
}

function fakeProject() {
  const dir = tmpDir('ps-genb-');
  writeFiles(dir, { 'core/a.py': SRC });
  return dir;
}
const base = { files: ['core/a.py'], read: () => SRC };

test('pipeline: unstable and catch-nothing tests dropped, one target per lines, class in the name, project untouched', async () => {
  const dir = fakeProject();
  try {
    const before = treeHash(dir);
    const { mod, calls } = fakeLang();
    const r = await gen.generateLang(dir, mod, { perFunction: 3 }, base);
    assert.strictEqual(treeHash(dir), before);
    assert.deepStrictEqual(r.kept.map((k) => [k.id, k.target]), [['tests/test_fake.py::A', 'core/a.py: K.A']]);
    const why = Object.fromEntries(r.dropped.map((d) => [d.test || d.target, d.why]));
    assert.deepStrictEqual(why, { 'core/a.py: Z': 'no plain answers', 'tests/test_fake.py::C': 'unstable', 'tests/test_fake.py::B': 'catches-nothing' });
    // Три теста на одни строки - мутанты строк один раз, не трижды.
    assert.strictEqual(r.mutants.total, 3);
    assert.strictEqual(calls.after.filter(Boolean).length, 3);
    assert.strictEqual(calls.after[calls.after.length - 1], null, 'afterMutate(null) once at the end restores the build');
    assert.match(r.files[0].content, /^A:catches 3 mutants: line 2 /m);
  } finally { rm(dir); }
});

test('pipeline: a mutant run that did not start kills nothing; then no test is kept', async () => {
  const dir = fakeProject();
  try {
    const { mod } = fakeLang({ mutantError: true });
    const r = await gen.generateLang(dir, mod, {}, base);
    assert.deepStrictEqual([r.kept, r.files, r.mutants.caught], [[], [], 0]);
    assert.ok(r.mutants.total > 0);
  } finally { rm(dir); }
});

test('pipeline: cancel in the middle of the mutants stops at once and says so', async () => {
  const dir = fakeProject();
  try {
    const ac = new AbortController();
    const { mod, calls } = fakeLang({ abort: ac, abortAfter: 1 });
    const r = await gen.generateLang(dir, mod, { signal: ac.signal, perFunction: 5 }, base);
    assert.ok(r.notes.includes('cancelled'));
    assert.strictEqual(calls.after.filter(Boolean).length, 1, 'no mutant after the cancel');
    assert.strictEqual(r.mutants.total, 1, 'only mutants that ran are counted');
  } finally { rm(dir); }
});

test('pipeline: a test red on the final run is not delivered', async () => {
  const dir = fakeProject();
  try {
    const { mod } = fakeLang({ finalFail: true });
    const r = await gen.generateLang(dir, mod, {}, base);
    assert.deepStrictEqual([r.kept, r.files], [[], []]);
    assert.ok(r.dropped.some((d) => d.test === 'tests/test_fake.py::A' && d.why === 'fails-on-real-code'));
  } finally { rm(dir); }
});

test('pipeline: maxMutants caps the runs, the rest is reported as more', async () => {
  const dir = fakeProject();
  try {
    const { mod, calls } = fakeLang();
    const r = await gen.generateLang(dir, mod, { maxMutants: 2, perFunction: 5 }, base);
    assert.strictEqual(calls.after.filter(Boolean).length, 2);
    assert.ok(r.mutants.more >= 1 && r.mutants.total === 2, JSON.stringify(r.mutants));
  } finally { rm(dir); }
});

// ---------- JavaScript: какие файлы, ошибки запуска ----------
test('JS: broken package.json, unreadable, huge and function-less files are not tried', () => {
  const files = ['src/core/a.js', 'src/core/none.js', 'src/core/big.js', 'src/core/gone.js'];
  const read = (f) => ({ 'package.json': '{ not json', 'src/core/a.js': 'function f(x) { return x; }', 'src/core/none.js': 'const x = 1;', 'src/core/big.js': `function f() {}\n${'x'.repeat(400001)}` }[f] ?? null);
  assert.deepStrictEqual(js.sources(files, read).map((s) => [s.file, s.mode]), [['src/core/a.js', 'script']]);
});

test('JS: no node is "no node"; a cancelled run tries nothing; test run errors, time-outs and load errors', async () => {
  const dir = tmpDir('ps-genb-js-');
  try {
    const files = ['src/core/a.js'];
    const read = () => 'module.exports = { f: (n) => n + 1 };';
    const noNode = await js.probe({ files, read, base: dir, dir, seed: 1, run: async () => ({ error: 'ENOENT', stdout: '' }) });
    assert.deepStrictEqual(noNode.skipped, [{ file: 'src/core/a.js', why: 'no node' }]);
    const ac = new AbortController();
    ac.abort();
    let ran = 0;
    const none = await js.probe({ files, read, base: dir, dir, seed: 1, signal: ac.signal, run: async () => { ran += 1; return { stdout: '' }; } });
    assert.deepStrictEqual([ran, none.targets], [0, []]);
    const seq = [{ stdout: '', timedOut: true }, { stdout: 'TAP version 13\n' }, { stdout: 'ok 1 - x: f\n' }, { error: 'EPERM', stdout: '' }, { stdout: 'ok 1 - never' }];
    const r = await js.runTests({ base: dir, dir, run: async () => seq.shift() }, ['a', 'b', 'c', 'd', 'e']);
    assert.deepStrictEqual([r.timedOut, r.loadErrors, [...r.results.keys()], r.error], [true, ['b'], ['c::x: f'], 'EPERM']);
    assert.strictEqual(seq.length, 1, 'stops at the first error');
  } finally { rm(dir); }
});

// ---------- Python: пробник после зависания, прогон ----------
test('Python: a hung function is skipped and the probe runs again; cancelled run stops; no python', async () => {
  const dir = tmpDir('ps-genb-py-');
  try {
    const files = ['core/a.py'];
    const read = () => 'def slow(n):\n    return n\n\ndef ok(n):\n    return n\n';
    const seen = [];
    const run = async (cmd, args) => {
      seen.push(args.slice());
      if (!args.includes('--skip')) return { stdout: '{"start_probe": "slow"}\n', timedOut: true };
      return { stdout: '{"function": "ok", "cases": []}\n{"done": true}\n' };
    };
    const r = await py.probe({ files, read, base: dir, dir, seed: 3, python: 'py', run });
    assert.deepStrictEqual(r.targets.map((t) => t.name), ['ok']);
    assert.deepStrictEqual(r.dropped.map((d) => [d.name, d.why]), [['slow', 'hangs or too slow']]);
    assert.deepStrictEqual(seen[1].slice(-2), ['--skip', 'slow']);
    const cancelled = await py.probe({ files, read, base: dir, dir, seed: 3, python: 'py', run: async () => ({ stdout: '{"start_probe": "slow"}\n', cancelled: true }) });
    assert.deepStrictEqual([cancelled.targets, cancelled.dropped], [[], []], 'a cancelled run is not a hang');
    const ac = new AbortController();
    ac.abort();
    assert.deepStrictEqual((await py.probe({ files, read, base: dir, dir, signal: ac.signal, run })).targets, []);
    assert.strictEqual((await py.probe({ files, read, base: dir, dir, run: async () => ({ error: 'ENOENT', stdout: '' }) })).error, 'no-python');
    assert.deepStrictEqual(py.modules(['core/b.py', 'my-app/c.py'], () => null), []);
  } finally { rm(dir); }
});

test('Python: test run - load errors, the hung test on a time-out, the error of the start', async () => {
  const dir = tmpDir('ps-genb-pyr-');
  try {
    const out = '{"start": "t.py::A"}\n{"id": "t.py::A", "status": "pass"}\n{"load_error": true, "file": "u.py"}\n{"start": "t.py::B"}\n';
    const hung = await py.runTests({ base: dir, dir, python: 'py', run: async () => ({ stdout: out, timedOut: true }) }, ['t.py', 'u.py']);
    assert.deepStrictEqual([hung.hung, hung.loadErrors, hung.timedOut, hung.error], ['t.py::B', ['u.py'], true, null]);
    const calm = await py.runTests({ base: dir, dir, python: 'py', run: async () => ({ stdout: out }) }, ['t.py']);
    assert.strictEqual(calm.hung, null, 'no time-out - nobody hung');
    assert.strictEqual((await py.runTests({ base: dir, dir, python: 'py', run: async () => ({ stdout: '', error: 'ENOENT' }) }, ['t.py'])).error, 'ENOENT');
  } finally { rm(dir); }
});

// ---------- Lua ----------
test('Lua: function without parameters, harness failure reason, cancelled probe, run errors', async () => {
  const p = lua.parseProbe('PSGEN\tcase\tk\t{}\tok {1}\nPSGEN\tfn\tk\t1\t1\t\t\n', 'M');
  assert.deepStrictEqual([p.targets[0].params, p.targets[0].kinds, p.done], [[], [''], false]);
  const dir = tmpDir('ps-genb-lua-');
  try {
    const files = ['_shared/harness/run.py', 'M/mod/main.lua'];
    const failed = await lua.probe({ files, base: dir, dir, python: 'py', run: async () => ({ code: 1, stdout: '', stderr: 'lua error near x' }) });
    assert.deepStrictEqual(failed.skipped, [{ file: 'M/mod/main.lua', why: 'harness failed' }]);
    const ac = new AbortController();
    ac.abort();
    assert.deepStrictEqual((await lua.probe({ files, base: dir, dir, signal: ac.signal, run: async () => assert.fail('ran') })).targets, []);
    writeFiles(dir, { 'M/tests/score_gen_law.lua': 'law("k", {1}, 1, "ok {1}")\n', 'N/tests/score_gen_law.lua': 'law("q", {1}, 1, "ok {1}")\n' });
    const seq = [{ stdout: 'boom', stderr: '', timedOut: true, code: null }, { error: 'ENOENT' }];
    const r = await lua.runTests({ dir, python: 'py', run: async () => seq.shift() }, ['M/tests/score_gen_law.lua', 'N/tests/score_gen_law.lua']);
    assert.deepStrictEqual([r.timedOut, r.loadErrors, r.error, r.results.size], [true, ['M/tests/score_gen_law.lua'], 'ENOENT', 0]);
  } finally { rm(dir); }
});

// ---------- C# ----------
test('C#: methods in comments, unknown, generic or no parameters; test run without a pair or with an error', async () => {
  const src = [
    'public static class C {',
    '  // public static int InComment(int a) { return a; }',
    '  public static int NoArgs() { return 1; }',
    '  public static int Foreign(Foo a) { return 1; }',
    '  public static int Gen<T>(int a) where T : struct { return a; }',
    '  public static int Ok(int a) { return a; }',
    '}',
  ].join('\n');
  assert.deepStrictEqual(cs.methods(src).map((m) => m.name), ['Ok'], 'generic methods are not called through reflection');
  assert.deepStrictEqual(cs.pairs(['T/T.csproj'], () => null), []);
  const t = { cls: 'C', name: 'Ok', kinds: ['int'], start: 6, pair: { testDir: 'T' } };
  assert.strictEqual(cs.testId(t), 'T/ScoreGen/ScoreGen_C.cs::ScoreGen_C.Ok');
  const dir = tmpDir('ps-genb-cs-');
  try {
    const pairs = [{ test: 'T/T.csproj', testDir: 'T' }];
    let ran = 0;
    const none = await cs.runTests({ dir, base: dir, pairs, run: async () => { ran += 1; return {}; } }, ['Other/ScoreGen/X.cs']);
    assert.deepStrictEqual([ran, none.results.size, none.buildFailed], [0, 0, false]);
    const err = await cs.runTests({ dir, base: dir, pairs, run: async () => ({ error: 'ENOENT' }) }, ['T/ScoreGen/ScoreGen_C.cs']);
    assert.strictEqual(err.error, 'ENOENT');
    assert.strictEqual((await cs.runTests({ dir, base: dir, run: async () => ({}) }, ['T/ScoreGen/ScoreGen_C.cs'])).results.size, 0, 'no pairs known');
    // TRX: чужой класс и запись без имени не попадают в итоги.
    const run = async (cmd, args) => {
      const trxDir = args[args.indexOf('--results-directory') + 1];
      const name = args[args.indexOf('--logger') + 1].replace(/^trx;LogFileName=/, '');
      fs.mkdirSync(trxDir, { recursive: true });
      fs.writeFileSync(path.join(trxDir, name), '<UnitTestResult outcome="Passed" /><UnitTestResult testName="ProjectScore.Generated.ScoreGen_Other.X" outcome="Passed" /><UnitTestResult testName="ProjectScore.Generated.ScoreGen_C.Ok" />');
      return { code: 0 };
    };
    const got = await cs.runTests({ dir, base: dir, pairs, run }, ['T/ScoreGen/ScoreGen_C.cs']);
    assert.deepStrictEqual([...got.results], [['T/ScoreGen/ScoreGen_C.cs::ScoreGen_C.Ok', 'fail']], 'no outcome - not passed');
  } finally { rm(dir); }
});

test('C#: probe - empty files and libraries without methods skipped, unknown lines ignored, a crash without a name ends the pair', async () => {
  const dir = tmpDir('ps-genb-csp-');
  try {
    const files = ['L/L.csproj', 'L/A.cs', 'L/Empty.cs', 'L/obj/Gen.cs', 'M/M.csproj', 'M/B.cs'];
    const text = { 'L/A.cs': 'public static class A {\n  public static int One(int a) { return a + 1; }\n  public static int Two(int a) { return a + 2; }\n}\n', 'L/Empty.cs': '', 'L/obj/Gen.cs': 'public static class G { public static int X(int a) { return a; } }', 'M/B.cs': 'class B { }' };
    const pairs = [{ test: 'T/T.csproj', testDir: 'T', lib: 'L/L.csproj', libDir: 'L', asm: 'L', tfm: 'net8.0' }, { test: 'U/U.csproj', testDir: 'U', lib: 'M/M.csproj', libDir: 'M', asm: 'M', tfm: 'net8.0' }];
    const probes = [];
    const run = async (cmd, args) => {
      if (args[0] === 'build') return { code: 0 };
      const specs = JSON.parse(fs.readFileSync(args[1], 'utf8'));
      probes.push(specs.map((s) => s.name));
      const one = specs.find((s) => s.name === 'One');
      return { code: 1, stdout: `${JSON.stringify({ id: 'unknown#x', full: 'A' })}\n${JSON.stringify({ id: one.id, full: 'A', cases: [] })}\n` };
    };
    const r = await cs.probe({ dir, base: dir, files, read: (f) => text[f], pairs, run });
    assert.deepStrictEqual(r.targets.map((t) => t.name), ['One']);
    assert.deepStrictEqual(probes, [['One', 'Two']], 'one probe run: no start mark - nothing to skip and retry; M has no methods');
    assert.deepStrictEqual(r.dropped, []);
  } finally { rm(dir); }
});

// ---------- мутанты, отбор, патч: края ----------
test('mutants: comments and strings left open to the end of the file are masked to the end', () => {
  const cases = [
    ['js', 'a < b /* x < y'],
    ['csharp', 'a < b /* x < y'],
    ['lua', 'return a < b --[[ x < y'],
    ['python', 'a < b\ns = """x < y'],
    ['js', "a < b; s = 'x < y\nc < d"],
  ];
  for (const [lang, text] of cases) {
    const ms = mutate(text, lang, 1, 99, 100).filter((m) => m.from === '<');
    const want = lang === 'js' && text.includes('\nc < d') ? 2 : 1;
    assert.strictEqual(ms.length, want, `${lang}: ${text}`);
  }
  assert.ok(codeMask('x # c', 'python').slice(2).every((v) => !v));
  assert.strictEqual(skipLine('def f():', 'cobol'), false);
  assert.deepStrictEqual(rulesFor('cobol').map((r) => r[2]), rulesFor('python').slice(0, 9).map((r) => r[2]));
});

test('mutants: any text in any language - every mutant differs from the source by one replacement, none twice', () => {
  const arb = fc.array(fc.constantFrom('a < b', 'x >= 1', '/* c > 2 */', "'s < t'", '-- d > 3', '"u + 1"', 'n = n * 2', 'if a == b and c or d', '`q`', '[[ e < 5 ]]', '@"v < 1"', 'k = !k && j || i', 'true', 'nil ~= z'), { minLength: 1, maxLength: 10 }).map((l) => l.join('\n'));
  fc.assert(fc.property(arb, fc.constantFrom('python', 'js', 'csharp', 'lua'), (text, lang) => {
    const ms = mutate(text, lang, 1, 99, 200);
    const keys = new Set(ms.map((m) => m.text));
    assert.strictEqual(keys.size, ms.length, 'no duplicate mutants');
    for (const m of ms) assert.strictEqual(m.text.length, text.length - m.from.length + m.to.length);
  }), RUNS);
});

test('select and killers: missing kill lists and load errors are taken as none', () => {
  assert.deepStrictEqual(sel.killers(['a::x'], { results: new Map([['a::x', 'fail']]) }), ['a::x']);
  const r = sel.select(['t'], [{ key: 'm' }, { key: 'n', killedBy: ['t', 'stranger'] }]);
  assert.deepStrictEqual([r.kept, r.caught], [[{ id: 't', kills: ['n'] }], 1]);
});

test('patch: an existing empty file and a file made empty', () => {
  const p = makePatch([{ path: 'a.txt', content: 'x\n' }, { path: 'b.txt', content: '' }], (f) => ({ 'a.txt': '', 'b.txt': 'y\n' }[f]));
  assert.match(p, /^@@ -0,0 \+1,1 @@$/m);
  assert.match(p, /^@@ -1,1 \+0,0 @@$/m);
});

// 20+ запусков без утечек: файл тестов не оставляет после себя папок во временной.
test('helpers: the quiet settings folders are removed when the test process ends', () => {
  for (const d of [QUIET.memoryRoot, QUIET.shotsRoot, QUIET.dataDir]) assert.ok(fs.existsSync(d));
  const r = spawnSync(process.execPath, ['-e', `const h = require(${JSON.stringify(path.join(__dirname, 'helpers.js'))}); console.log(JSON.stringify([h.QUIET.memoryRoot, h.QUIET.shotsRoot, h.QUIET.dataDir]));`], { encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  const dirs = JSON.parse(r.stdout);
  assert.strictEqual(dirs.length, 3);
  for (const d of dirs) assert.ok(!fs.existsSync(d), `left behind: ${d}`);
});
