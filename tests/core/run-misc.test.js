'use strict';
// Законы запуска чужих программ и мелочей вокруг прогона: тайм-аут, отмена, вывод по
// строкам, нет программы; копия git-репо; своё окружение Python; консоль --deep.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runAsync, runSync } = require('../../src/core/run');
const common = require('../../src/core/tests/common');
const py = require('../../src/core/tests/python');
const { main } = require('../../src/cli');
const { tmpDir, rm, writeFiles, git, FIXTURES, QUIET } = require('./helpers');

const NODE = process.execPath;

test('runAsync: output by lines, exit code, low priority does not break the run', async () => {
  const lines = [];
  const r = await runAsync(NODE, ['-e', 'console.log("a");console.log("b");process.stderr.write("e");process.exit(3)'], { onLine: (l) => lines.push(l) });
  assert.strictEqual(r.code, 3);
  assert.deepStrictEqual(lines.filter(Boolean), ['a', 'b']);
  assert.strictEqual(r.stderr, 'e');
  assert.strictEqual(r.timedOut, false);
});

test('runAsync: timeout kills the process, cancel kills it too; a missing program is an error, not a throw', async () => {
  const t0 = Date.now();
  const r = await runAsync(NODE, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 500 });
  assert.strictEqual(r.timedOut, true);
  assert.ok(Date.now() - t0 < 10000);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 300);
  const c = await runAsync(NODE, ['-e', 'setInterval(() => {}, 1000)'], { signal: ac.signal, timeout: 20000 });
  assert.strictEqual(c.cancelled, true);
  const pre = new AbortController();
  pre.abort();
  const p = await runAsync(NODE, ['-e', 'setInterval(() => {}, 1000)'], { signal: pre.signal, timeout: 20000 });
  assert.strictEqual(p.cancelled, true);
  const m = await runAsync('surely-no-such-program-xyz', [], {});
  assert.ok(m.error);
  const s = runSync('surely-no-such-program-xyz', []);
  assert.ok(s.error);
  assert.strictEqual(runSync(NODE, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 300 }).timedOut, true);
});

test('copy of a git repo: tracked and new files, ignored data stays behind', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'a.py': 'x', '.gitignore': 'data/\n', 'data/big.bin': 'zzz' });
    git(d, 'init', '-q');
    git(d, 'add', 'a.py', '.gitignore');
    writeFiles(d, { 'new.py': 'y' });
    const list = common.filesToCopy(d).sort();
    assert.deepStrictEqual(list, ['.gitignore', 'a.py', 'new.py']);
    const c = common.copyProject(d, { linkNodeModules: false });
    assert.ok(!fs.existsSync(path.join(c.dir, 'data')));
    common.removeTmp(c.base);
    common.removeTmp(path.join(os.homedir(), 'not-a-temp-folder-xyz'));
  } finally { rm(d); }
});

test('python: own environment is preferred over the system one', () => {
  const d = tmpDir();
  try {
    assert.strictEqual(py.findPython(d, {}).own, false);
    assert.strictEqual(py.findPython(d, { PROJECTSCORE_PYTHON: 'C:/py/python.exe' }).exe, 'C:/py/python.exe');
    const exe = process.platform === 'win32' ? path.join(d, '.venv', 'Scripts', 'python.exe') : path.join(d, '.venv', 'bin', 'python');
    writeFiles(path.dirname(exe), { [path.basename(exe)]: '' });
    assert.deepStrictEqual(py.findPython(d), { exe, own: true, venv: '.venv' });
  } finally { rm(d); }
});

test('cli: --deep runs the deep score and prints progress to stderr', async () => {
  const root = tmpDir();
  try {
    writeFiles(root, { 'settings.json': JSON.stringify({ network: false, audit: false, memoryRoot: QUIET.memoryRoot }) });
    const o = { out: '', err: '' };
    const r = await main([path.join(FIXTURES, 'good'), '--deep', '--json'], { out: (s) => { o.out += s; }, err: (s) => { o.err += s; } }, { PROJECTSCORE_DATA: root });
    assert.strictEqual(r.code, 0);
    assert.match(o.err, /\.\.\. tests\.python/);
    assert.strictEqual(JSON.parse(o.out).tool, 'ProjectScore');
  } finally { rm(root); }
});
