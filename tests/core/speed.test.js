'use strict';
// Законы раздела «Скорость и память» (этап 8) на поддельных «программах»: честная, утекающая
// от запуска к запуску, падающая на битых настройках, грузящая процессор в простое, сразу
// умирающая. Всё невидимо, во временной копии и временном профиле, свои PID.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const run = require('../../src/core/speed/speed-run');
const proc = require('../../src/core/speed/proc');
const speed = require('../../src/core/analyzers/speed');
const { tmpDir, rm, writeFiles, treeHash, QUIET } = require('./helpers');

const KEEP = 'setInterval(() => {}, 1000);\n';
const APPS = {
  good: "const fs = require('fs'); const p = require('path').join(process.env.DEMO_DATA, 'settings.json');\nlet s = {}; try { s = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { s = {}; }\ns.runs = (s.runs || 0) + 1; fs.writeFileSync(p, JSON.stringify(s));\nfs.appendFileSync('app.log', 'started\\n');\n" + KEEP,
  leaky: "const fs = require('fs'); const p = require('path').join(process.env.DEMO_DATA, 'history.txt');\nfs.appendFileSync(p, Buffer.alloc(8 * 1024 * 1024, 120));\nglobalThis.keep = Buffer.alloc(fs.statSync(p).size, 1);\n" + KEEP,
  crashy: "const fs = require('fs'); const p = require('path').join(process.env.DEMO_DATA, 'settings.json');\nconst s = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};\nfs.writeFileSync(p, JSON.stringify(s));\n" + KEEP,
  busy: "setInterval(() => { const t = Date.now(); while (Date.now() - t < 45) { /* burn */ } }, 50);\n",
  dead: "console.error('cannot start'); process.exit(3);\n",
};

function app(kind) {
  const d = tmpDir(`ps-speed-${kind}-`);
  writeFiles(d, { 'app.js': APPS[kind] });
  return d;
}

const FAST = { settleMs: 700, repeatSettleMs: 600, idleMs: 1500, launches: 7 };
const launcher = { kind: 'process', cmd: process.execPath, args: ['app.js'], envName: 'DEMO_DATA', env: {} };

test('law: growth detector - steady series never grow, a steady climb always does', () => {
  fc.assert(fc.property(fc.double({ min: 20, max: 500, noNaN: true }), fc.array(fc.double({ min: -0.02, max: 0.02, noNaN: true }), { minLength: 8, maxLength: 25 }), (base, noise) => {
    const flat = noise.map((n) => base * (1 + n));
    assert.strictEqual(proc.grows(flat), false);
    const climb = noise.map((n, i) => base * (1 + 0.05 * i + n / 4));
    assert.strictEqual(proc.grows(climb), true);
  }), { numRuns: 150, seed: 31 });
  assert.strictEqual(proc.slope([1, 2, 3, 4]), 1);
  assert.strictEqual(proc.slope([5]), 0);
  assert.strictEqual(proc.grows([1, 2, 3]), false, 'too few points');
  assert.strictEqual(proc.grows([10, 20, 100, 100, 100, 100, 100]), false, 'warm-up launches are not growth');
  assert.strictEqual(proc.grows([100, 100, 100, 102, 104, 106, 108]), false, 'under 15 % in total is not growth');
});

test('honest app: memory and handles steady over launches, settings survive garbage, nothing left in the project', async () => {
  const d = app('good');
  try {
    const before = treeHash(d);
    const r = await run.analyze(d, { ...FAST, launcher });
    assert.strictEqual(treeHash(d), before, 'the project folder was touched');
    assert.ok(r.alive);
    assert.ok(r.memMB > 5 && r.memMB < 500, String(r.memMB));
    assert.strictEqual(r.launches.length, 7);
    assert.deepStrictEqual(r.spoiled, ['settings.json']);
    assert.strictEqual(r.brokenOk, true);
    const sec = speed.analyze(d, { speedRun: r });
    assert.deepStrictEqual(sec.findings.map((f) => f.rule), []);
    assert.strictEqual(sec.checks.find((c) => c.id === 'launches').status, 'ok');
  } finally { rm(d); }
});

test('leaky app: memory grows launch after launch - B', async () => {
  const d = app('leaky');
  try {
    const r = await run.analyze(d, { ...FAST, launcher });
    const sec = speed.analyze(d, { speedRun: r });
    assert.ok(sec.findings.some((f) => f.rule === 'speed.leak'), JSON.stringify(r.launches));
  } finally { rm(d); }
});

test('crashy app: garbage in its settings file crashes it - A', async () => {
  const d = app('crashy');
  try {
    const r = await run.analyze(d, { ...FAST, launches: 1, launcher });
    assert.strictEqual(r.brokenOk, false);
    const sec = speed.analyze(d, { speedRun: r });
    assert.deepStrictEqual(sec.findings.filter((f) => f.rule === 'speed.broken').map((f) => [f.level, f.params.files]), [['A', 'settings.json']]);
  } finally { rm(d); }
});

test('busy app: loads the CPU while idle - B; dead app: did not start - A', async () => {
  const d = app('busy');
  const e = app('dead');
  try {
    const r = await run.analyze(d, { ...FAST, launches: 1, launcher });
    assert.ok(r.idleCpuPct > 20, String(r.idleCpuPct));
    assert.ok(speed.analyze(d, { speedRun: r }).findings.some((f) => f.rule === 'speed.idle'));
    const x = await run.analyze(e, { ...FAST, launcher });
    assert.strictEqual(x.alive, false);
    const sec = speed.analyze(e, { speedRun: x });
    assert.strictEqual(sec.findings[0].rule, 'speed.dead');
    assert.strictEqual(sec.findings[0].params.code, 3);
    assert.match(sec.findings[0].params.out, /cannot start/);
  } finally { rm(d); rm(e); }
});

test('what to start: Python Qt with a data env var; devices, Electron, WPF and no env var are not started', () => {
  const read = (files) => (f) => files[f] === undefined ? null : files[f];
  let files = { 'main.py': 'from PySide6.QtWidgets import QApplication\nimport os\nDATA = os.environ.get("CALC_DATA", "x")\n' };
  let s = run.launchSpec('.', Object.keys(files), read(files), 'py.exe');
  assert.deepStrictEqual([s.kind, s.cmd, s.args, s.envName, s.env.QT_QPA_PLATFORM], ['process', 'py.exe', ['main.py'], 'CALC_DATA', 'offscreen']);
  files = { 'main.py': 'import os\n' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'no-temp-profile');
  files = { 'main.py': 'import os\nos.environ.get("APP_DATA")\n', 'printer.py': 'class Printer: pass\n' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'device-risk');
  files = { 'package.json': '{"devDependencies":{"electron":"30"}}', 'index.html': '<html></html>' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'electron');
  files = { 'index.html': '<html></html>' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).kind, 'web');
  files = { 'App/Main.xaml': '<Window/>' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'wpf');
  files = { 'package.json': '{"scripts":{"start":"node app.js"}}', 'app.js': 'const d = process.env.TOOL_HOME;\n' };
  s = run.launchSpec('.', Object.keys(files), read(files));
  assert.deepStrictEqual([s.kind, s.args, s.envName], ['process', ['app.js'], 'TOOL_HOME']);
  files = { 'package.json': '{"bin":"cli.js","scripts":{"start":"node cli.js serve --open"}}', 'cli.js': 'const d = process.env.TOOL_HOME;\n' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'no-app', 'a console tool with arguments is not started');
  assert.strictEqual(run.launchSpec('.', ['README.md'], read({})).note, 'no-app');
  assert.strictEqual(run.profileEnv(['a.py'], () => 'os.environ.get("APPDATA")'), null, 'system folders are not project folders');
});

test('web: start time, heap, idle CPU, long frames, launches; garbage in localStorage that breaks the page is found', async () => {
  const d = tmpDir('ps-speed-web-');
  try {
    writeFiles(d, { 'index.html': '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body><p>x</p><script>const s = JSON.parse(localStorage.getItem("cfg") || "{}"); localStorage.setItem("cfg", JSON.stringify({ n: (s.n || 0) + 1 })); const t = Date.now(); while (Date.now() - t < 260) {}</script></body></html>' });
    const r = await run.analyze(d, { files: ['index.html'], read: (f) => fs.readFileSync(path.join(d, f), 'utf8'), idleMs: 600, launches: 5, repeatSettleMs: 100 });
    assert.strictEqual(r.kind, 'web');
    assert.ok(r.startupMs > 0);
    assert.strictEqual(r.launches.length, 5);
    assert.ok(r.longFrames.length >= 1, JSON.stringify(r.longFrames));
    assert.deepStrictEqual(r.spoiled, ['cfg']);
    assert.strictEqual(r.brokenOk, false);
    const sec = speed.analyze(d, { speedRun: r });
    assert.ok(sec.findings.some((f) => f.rule === 'speed.frames'));
    assert.ok(sec.findings.some((f) => f.rule === 'speed.broken'));
  } finally { rm(d); }
});

test('build size: the biggest installer in dist; none - not needed; no run - "by button"', () => {
  const d = tmpDir();
  try {
    let sec = speed.analyze(d, {});
    assert.strictEqual(sec.checks.find((c) => c.id === 'distSize').status, 'na');
    assert.strictEqual(sec.checks.find((c) => c.id === 'startup').note.en, 'by button (tick "speed and memory")');
    assert.strictEqual(sec.score, null);
    fs.mkdirSync(path.join(d, 'dist'));
    fs.writeFileSync(path.join(d, 'dist', 'App Setup 1.0.0.exe'), Buffer.alloc(1024));
    fs.writeFileSync(path.join(d, 'dist', 'notes.txt'), 'x');
    sec = speed.analyze(d, {});
    assert.strictEqual(sec.dist.file, 'dist/App Setup 1.0.0.exe');
    assert.strictEqual(sec.checks.find((c) => c.id === 'distSize').status, 'ok');
    const fd = fs.openSync(path.join(d, 'dist', 'Big.zip'), 'w');
    fs.ftruncateSync(fd, (speed.DIST_MB + 5) * 1048576);
    fs.closeSync(fd);
    sec = speed.analyze(d, {});
    assert.strictEqual(sec.findings[0].rule, 'speed.dist');
    sec = speed.analyze(d, { speedRun: { found: false, note: 'electron' } });
    assert.strictEqual(sec.checks.find((c) => c.id === 'idle').note.en, 'Electron windows are never started: they grabbed the mouse');
  } finally { rm(d); }
});

test('process stats of a missing pid - null; of our own process - numbers', () => {
  assert.strictEqual(proc.stats(2147483646), null);
  const s = proc.stats(process.pid);
  assert.ok(s && s.memMB > 1 && s.handles > 0 && s.cpuSec >= 0, JSON.stringify(s));
  void QUIET;
});

test('speed section from ready results: slow start, memory growing while idle, handles growing, too few launches, unknown exit', () => {
  const d = tmpDir();
  try {
    const base = { found: true, alive: true, memMB: 50, memLaterMB: 50, idleCpuPct: 1, launches: [10, 10, 10, 10, 10, 10], handles: [100, 100, 100, 100, 100, 100], spoiled: [] };
    const sec = (extra) => speed.analyze(d, { speedRun: Object.assign({}, base, extra) });
    const rules = (s) => s.findings.map((f) => `${f.rule}:${f.level}`);
    assert.deepStrictEqual(rules(sec({ startupMs: 6000 })), ['speed.startup:B']);
    assert.deepStrictEqual(rules(sec({ startupMs: 3000 })), ['speed.startup:V']);
    assert.deepStrictEqual(rules(sec({ memLaterMB: 90 })), ['speed.memIdle:B']);
    assert.deepStrictEqual(rules(sec({ handles: [100, 100, 100, 130, 160, 190, 220] })), ['speed.handles:B']);
    assert.strictEqual(sec({ launches: [10, 10] }).checks.find((c) => c.id === 'launches').status, 'skip');
    assert.strictEqual(sec({ alive: false, exitCode: null, output: '' }).findings[0].params.code, '?');
    assert.strictEqual(sec({ spoiled: ['a.json'], brokenOk: true }).checks.find((c) => c.id === 'brokenSettings').status, 'ok');
    assert.deepStrictEqual(sec({}).run.launches, base.launches);
  } finally { rm(d); }
});

test('deep score with "speed and memory": a Node app with its own data variable is measured', async () => {
  const { deepScore } = require('../../src/core/deep');
  const d = tmpDir('ps-speed-deep-');
  try {
    writeFiles(d, { 'package.json': JSON.stringify({ name: 'demo', scripts: { start: 'node app.js' } }), 'app.js': APPS.good.replace(/DEMO_DATA/g, 'DEMOAPP_DATA') });
    const steps = [];
    const rep = await deepScore(d, { ...QUIET, parts: { speed: true }, settleMs: 600, idleMs: 500, launches: 5, repeatSettleMs: 500, onProgress: (s) => steps.push(s) });
    const sec = rep.sections.find((s) => s.id === 'speed');
    assert.strictEqual(sec.run.kind, 'process');
    assert.strictEqual(sec.run.launches.length, 5);
    assert.ok(steps.includes('speed.start') && steps.includes('speed.launch'));
    assert.notStrictEqual(sec.score, null);
  } finally { rm(d); }
});

test('what to start: package __main__, broken package.json, node start with devices or without a data variable', () => {
  const read = (files) => (f) => (files[f] === undefined ? null : files[f]);
  let files = { 'calc/__main__.py': 'import os\nos.environ.get("CALC_HOME")\n' };
  assert.deepStrictEqual(run.launchSpec('.', Object.keys(files), read(files)).args, ['-m', 'calc']);
  files = { 'package.json': '{broken', 'index.html': '<html></html>' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).kind, 'web');
  files = { 'package.json': '{"scripts":{"start":"node app.js"}}', 'app.js': 'const s = new SerialPort(); process.env.X_DATA;\n' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'device-risk');
  files = { 'package.json': '{"scripts":{"start":"node app.js"}}', 'app.js': 'console.log(1)\n' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'no-temp-profile');
  files = { 'package.json': '{"scripts":{"start":"node missing.js"}}' };
  assert.strictEqual(run.launchSpec('.', Object.keys(files), read(files)).note, 'no-app');
  assert.strictEqual(run.profileEnv(['tests/a.py', 'b.py'], (f) => (f === 'b.py' ? 'os.getenv("BEE_CONFIG")' : 'os.environ["NOPE_DIR"]')), 'BEE_CONFIG');
});

test('process run: cancel during the launches; garbage settings that kill the app after start', async () => {
  const d = app('good');
  try {
    const ac = new AbortController();
    const r = await run.analyze(d, { ...FAST, launches: 50, launcher, onProgress: (s, x) => { if (s === 'speed.launch' && x.i === 2) ac.abort(); }, signal: ac.signal });
    assert.strictEqual(r.cancelled, true);
    assert.ok(r.launches.length < 50);
  } finally { rm(d); }
  const e = tmpDir('ps-speed-dies-');
  try {
    writeFiles(e, { 'app.js': "const fs = require('fs'); const p = require('path').join(process.env.DEMO_DATA, 'cfg.ini');\nif (fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes('broken')) { setTimeout(() => { throw new Error('Unhandled'); }, 50); }\nfs.writeFileSync(p, 'x=1');\nsetInterval(() => {}, 1000);\n" });
    const r = await run.analyze(e, { ...FAST, launches: 1, launcher });
    assert.deepStrictEqual(r.spoiled, ['cfg.ini']);
    assert.strictEqual(r.brokenOk, false);
  } finally { rm(e); }
});
