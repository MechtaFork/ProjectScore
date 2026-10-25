'use strict';
// Скорость и память (этап 8), по кнопке. Запуски - только невидимо и во временном профиле:
//   web     - страница проекта в headless Chromium (свой сервер файлов, только чтение);
//   process - программа проекта (Python Qt с QT_QPA_PLATFORM=offscreen, Node без окон),
//             ТОЛЬКО если проект умеет брать папку данных из переменной окружения
//             (XXX_DATA / XXX_HOME / XXX_PROFILE ...): иначе программа писала бы в настоящий
//             профиль Алексея - тогда «не проверено». Программы с принтером, камерой и
//             портами не запускаются вовсе.
// Замеры: время открытия, память после запуска и после простоя, нагрузка процессора в
// простое, долгие кадры (web), N запусков подряд (память и хэндлы не растут), битые файлы
// настроек (мусор в профиле / localStorage) не роняют.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const proc = require('./proc');
const { killTree } = require('../run');
const webRun = require('../look/web-run');
const common = require('../tests/common');

const ENV_DIR_RE = [
  /os\.environ(?:\.get)?\(\s*["']([A-Z][A-Z0-9_]*(?:DATA|HOME|PROFILE|SETTINGS|CONFIG|DIR)[A-Z0-9_]*)["']/,
  /os\.getenv\(\s*["']([A-Z][A-Z0-9_]*(?:DATA|HOME|PROFILE|SETTINGS|CONFIG|DIR)[A-Z0-9_]*)["']/,
  /os\.environ\[\s*["']([A-Z][A-Z0-9_]*(?:DATA|HOME|PROFILE|SETTINGS|CONFIG|DIR)[A-Z0-9_]*)["']\s*\]/,
  /process\.env\.([A-Z][A-Z0-9_]*(?:DATA|HOME|PROFILE|SETTINGS|CONFIG|DIR)[A-Z0-9_]*)/,
];
const DEVICE_RE = /\b(printer|принтер|VideoCapture|camera|камер|serial\.Serial|pyserial|SerialPort|COM\d\b|smtplib|telegram|socket\.connect)\b/i;
const SKIP_ENV = new Set(['APPDATA', 'LOCALAPPDATA', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'PROGRAMDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
  'PYTHONHOME', 'NODE_DIR', 'WINDIR', 'SYSTEMROOT', 'SYSTEMDRIVE', 'PROGRAMFILES', 'COMMONPROGRAMFILES', 'PUBLIC', 'ALLUSERSPROFILE', 'ONEDRIVE',
  'HOMEDRIVE', 'HOMEPATH', 'VIRTUAL_ENV', 'CONDA_PREFIX', 'JAVA_HOME', 'ANDROID_HOME', 'DOTNET_ROOT', 'GITHUB_WORKSPACE', 'RUNNER_TEMP']);

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Переменная окружения проекта для папки данных: первая найденная в его коде.
function profileEnv(files, read) {
  for (const f of files.filter((x) => /\.(py|js|cjs|mjs)$/.test(x) && !/(^|\/)(tests?|node_modules|vendor|dist)\//.test(x)).slice(0, 600)) {
    const text = read(f) || '';
    for (const re of ENV_DIR_RE) {
      const m = text.match(re);
      if (m && !SKIP_ENV.has(m[1])) return m[1];
    }
  }
  return null;
}

// Как запустить программу проекта невидимо. { kind, cmd, args, env } или { kind: null, note }.
function launchSpec(root, files, read, python) {
  const pages = webRun.entryPages(files);
  const own = files.filter((f) => !/(^|\/)(tests?|node_modules|vendor|dist|build)\//.test(f));
  const pyMain = ['main.py', 'app.py', 'run.py'].find((f) => files.includes(f))
    || own.find((f) => /^[^/]+\/__main__\.py$/.test(f));
  const pkg = files.includes('package.json') ? (() => { try { return JSON.parse(read('package.json')); } catch { return null; } })() : null;
  const electron = pkg && JSON.stringify(Object.assign({}, pkg.dependencies, pkg.devDependencies)).includes('"electron"');
  const devices = own.filter((f) => /\.(py|js)$/.test(f)).slice(0, 800).some((f) => DEVICE_RE.test(read(f) || ''));
  if (pyMain && !electron) {
    if (devices) return { kind: null, note: 'device-risk' };
    const envName = profileEnv(files, read);
    if (!envName) return { kind: null, note: 'no-temp-profile' };
    const main = pyMain.endsWith('__main__.py') ? ['-m', pyMain.split('/')[0]] : [pyMain];
    return { kind: 'process', cmd: python || (process.platform === 'win32' ? 'python' : 'python3'), args: main, envName, env: { QT_QPA_PLATFORM: 'offscreen', QT_OPENGL: 'software', SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', PYTHONDONTWRITEBYTECODE: '1' } };
  }
  if (pages.length && !electron) return { kind: 'web', pages };
  if (pkg && !electron) {
    // Консольные утилиты (bin) выходят сразу - это не программа для замеров; берём только start «node файл».
    const start = ((pkg.scripts && pkg.scripts.start) || '').match(/^node\s+(\S+\.c?js)\s*$/);
    const file = (start && start[1]) || null;
    if (file && files.includes(file.replace(/^\.\//, ''))) {
      if (devices) return { kind: null, note: 'device-risk' };
      const envName = profileEnv(files, read);
      if (!envName) return { kind: null, note: 'no-temp-profile' };
      return { kind: 'process', cmd: process.execPath, args: [file], envName, env: {} };
    }
  }
  if (electron) return { kind: null, note: 'electron' };
  if (files.some((f) => f.endsWith('.xaml'))) return { kind: null, note: 'wpf' };
  return { kind: null, note: 'no-app' };
}

// Один запуск процесса: память после settleMs, жив ли, вывод. Процесс убивается по своему PID.
async function launchOnce(spec, root, profile, opts, idleMs = 0) {
  // Свою переменную проекта и на всякий случай общие папки данных - во временный профиль.
  const env = Object.assign({}, process.env, spec.env || {}, { [spec.envName]: profile, APPDATA: path.join(profile, '_appdata'), LOCALAPPDATA: path.join(profile, '_localappdata'), XDG_CONFIG_HOME: path.join(profile, '_config'), PROJECTSCORE_RUN: '1' });
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_V8_COVERAGE;
  const child = spawn(spec.cmd, spec.args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* уже вышел */ }
  let out = '';
  let exited = null;
  child.stdout.on('data', (c) => { if (out.length < 20000) out += c; });
  child.stderr.on('data', (c) => { if (out.length < 20000) out += c; });
  child.on('exit', (code) => { exited = code === null ? -1 : code; });
  child.on('error', () => { exited = -2; });
  const t0 = Date.now();
  await sleep(opts.settleMs || 3000);
  const stat = (opts.stats || proc.stats)(child.pid);
  const res = { alive: exited === null && !!stat, exitCode: exited, memMB: stat ? stat.memMB : null, handles: stat ? stat.handles : null, cpu0: stat ? stat.cpuSec : null, output: '' };
  if (idleMs && res.alive) {
    await sleep(idleMs);
    const later = (opts.stats || proc.stats)(child.pid);
    if (later) {
      res.memLaterMB = later.memMB;
      res.idleCpuPct = Math.round(((later.cpuSec - stat.cpuSec) / (idleMs / 1000)) * 1000) / 10;
    }
  }
  res.ms = Date.now() - t0;
  if (exited === null) killTree(child.pid);
  await sleep(100);
  res.output = out.slice(-2000);
  return res;
}

const GARBAGE = '{broken\u0000 not json [[[';

// Подложить мусор во все файлы, которые программа создала в профиле.
function spoilProfile(profile) {
  const changed = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(json|ini|cfg|conf|xml|txt|dat|settings|toml|yaml|yml)$/i.test(e.name)) { fs.writeFileSync(p, GARBAGE); changed.push(path.relative(profile, p)); }
    }
  };
  walk(profile);
  return changed;
}

async function measureProcess(spec, root, opts) {
  const res = { kind: 'process', launches: [], handles: [] };
  const base = common.tmpRoot('projectscore-profile-');
  // Программа запускается из временной копии: всё, что она пишет рядом с собой, туда и ляжет.
  const cwd = opts.noCopy ? root : common.copyProject(root, { base, linkNodeModules: true }).dir;
  try {
    const profile = path.join(base, 'profile');
    fs.mkdirSync(profile, { recursive: true });
    if (opts.onProgress) opts.onProgress('speed.first');
    const first = await launchOnce(spec, cwd, profile, opts, opts.idleMs === undefined ? 30000 : opts.idleMs);
    Object.assign(res, { alive: first.alive, exitCode: first.exitCode, memMB: first.memMB, memLaterMB: first.memLaterMB, idleCpuPct: first.idleCpuPct, output: first.output });
    if (!first.alive) return res;
    const n = opts.launches || 20;
    for (let i = 0; i < n; i++) {
      if (opts.signal && opts.signal.aborted) { res.cancelled = true; return res; }
      if (opts.onProgress) opts.onProgress('speed.launch', { i: i + 1, n });
      const r = await launchOnce(spec, cwd, profile, Object.assign({}, opts, { settleMs: opts.repeatSettleMs || 1500 }));
      if (r.memMB !== null) res.launches.push(r.memMB);
      if (r.handles !== null) res.handles.push(r.handles);
    }
    if (opts.onProgress) opts.onProgress('speed.broken');
    res.spoiled = spoilProfile(profile);
    if (res.spoiled.length) {
      const b = await launchOnce(spec, cwd, profile, opts);
      res.brokenOk = b.alive && !/Traceback|Unhandled|SyntaxError: Unexpected token/.test(b.output);
      res.brokenOutput = res.brokenOk ? null : b.output;
    }
    return res;
  } finally {
    common.removeTmp(base);
  }
}

// Кусочки, которые выполняются внутри страницы (page.evaluate).
/* c8 ignore start - выполняется внутри браузера */
const B = {
  navMs: () => { const n = performance.getEntriesByType('navigation')[0]; return n ? Math.round(n.loadEventEnd || n.domContentLoadedEventEnd) : null; },
  heapMB: () => (performance.memory ? Math.round((performance.memory.usedJSHeapSize / 1048576) * 10) / 10 : null),
  longTasks: () => window.__longTasks || [],
  spoilStorage: (g) => { const k = []; try { for (let i = 0; i < localStorage.length; i++) k.push(localStorage.key(i)); for (const x of k) localStorage.setItem(x, g); } catch (e) { /* нет хранилища */ } return k; },
};
/* c8 ignore stop */

async function measureWeb(spec, root, opts) {
  const { chromium } = require('@playwright/test');
  const res = { kind: 'web', page: spec.pages[0], launches: [], longFrames: [] };
  const server = await webRun.serve(path.resolve(root));
  const url = `http://127.0.0.1:${server.address().port}/${spec.pages[0]}`;
  const browser = opts.browser || await chromium.launch({ headless: true, args: ['--window-position=-20000,-20000', '--enable-precise-memory-info', '--mute-audio'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    /* c8 ignore start - выполняется внутри браузера */
    await ctx.addInitScript(() => {
      Element.prototype.requestPointerLock = function () { return Promise.resolve(); };
      document.exitPointerLock = function () {};
      window.open = function () { return null; };
      window.__longTasks = [];
      try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch (e) { /* нет longtask */ }
    });
    /* c8 ignore stop */
    const errors = [];
    const open = async () => {
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(String(e.message || e)));
      await page.goto(url, { waitUntil: 'load', timeout: 30000 }).catch((e) => errors.push(String(e.message || e)));
      return page;
    };
    if (opts.onProgress) opts.onProgress('speed.first');
    const page = await open();
    const nav = await page.evaluate(B.navMs);
    res.startupMs = nav;
    const heap = () => page.evaluate(B.heapMB);
    res.memMB = await heap();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    const task = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value;
    const t0 = await task();
    const idleMs = opts.idleMs === undefined ? 30000 : opts.idleMs;
    await sleep(idleMs);
    res.idleCpuPct = Math.round((((await task()) - t0) / (idleMs / 1000)) * 1000) / 10;
    res.memLaterMB = await heap();
    res.longFrames = (await page.evaluate(B.longTasks)).filter((d) => d >= 200).map((d) => Math.round(d));
    await page.close();
    const n = opts.launches || 20;
    for (let i = 0; i < n; i++) {
      if (opts.signal && opts.signal.aborted) { res.cancelled = true; break; }
      if (opts.onProgress) opts.onProgress('speed.launch', { i: i + 1, n });
      const p = await open();
      await sleep(opts.repeatSettleMs || 300);
      const m = await p.evaluate(B.heapMB);
      if (m !== null) res.launches.push(m);
      await p.close();
    }
    if (opts.onProgress) opts.onProgress('speed.broken');
    const p = await ctx.newPage();
    await p.goto(url, { waitUntil: 'load' }).catch(() => {});
    const keys = await p.evaluate(B.spoilStorage, GARBAGE);
    await p.close();
    res.spoiled = keys;
    if (keys.length) {
      const before = errors.length;
      const q = await open();
      await sleep(500);
      await q.close();
      res.brokenOk = errors.length === before;
      res.brokenOutput = res.brokenOk ? null : errors.slice(before).join('\n').slice(0, 500);
    }
    res.alive = true;
    await ctx.close();
    return res;
  } finally {
    if (!opts.browser) await browser.close();
    server.close();
  }
}

// Размер сборки: самый большой файл в dist/release (только stat, без чтения).
function distSize(root) {
  let best = null;
  for (const d of ['dist', 'release', 'out/make', 'bin/Release']) {
    const dir = path.join(root, d);
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile() || !/\.(exe|msi|msix|zip|7z|appimage|dmg|scs|apk)$/i.test(e.name)) continue;
      const size = fs.statSync(path.join(dir, e.name)).size;
      if (!best || size > best.bytes) best = { file: `${d}/${e.name}`, bytes: size, mb: Math.round((size / 1048576) * 10) / 10 };
    }
  }
  return best;
}

// opts: { files, read, python, launcher (для тестов), settleMs, idleMs, launches, signal, onProgress }
async function analyze(root, opts = {}) {
  const spec = opts.launcher || launchSpec(root, opts.files || [], opts.read || (() => null), opts.python);
  if (!spec.kind) return { found: false, note: spec.note };
  const res = spec.kind === 'web' ? await measureWeb(spec, root, opts) : await measureProcess(spec, root, opts);
  res.found = true;
  res.ran = true;
  return res;
}

module.exports = { analyze, launchSpec, profileEnv, distSize, spoilProfile, launchOnce, GARBAGE };
