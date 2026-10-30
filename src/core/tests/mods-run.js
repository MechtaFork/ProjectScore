'use strict';
// Проверки модов при прогоне (этап 5), во временной копии:
//   Teardown - общий прогон проекта _shared/tdlib/ci_all.py (харнесс на каждом tests/*.lua,
//              check_mod.py, проверка выкладки, закон клавиш, подписи настроек);
//   ETS2/ATS - сборка .scs скриптом проекта tools/build_mods.py (в копии; нет игры - «не
//              проверено»).
// Результат в общем формате прогона: { lang: 'mods', found, ran, summary, tests, notes }.

const fs = require('fs');
const path = require('path');
const { runAsync } = require('../run');
const common = require('./common');
const pyRun = require('./python');

// Строки ci_all.py: «<мод>: <проверка> OK|FAIL ...», «key law: OK», «ALL CHECKS: ...».
function parseCiAll(text) {
  const tests = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^([\w .-]+?):\s+(.+?)\s+(OK|FAIL)\b/);
    if (m) { tests.push({ name: `${m[1]}: ${m[2]}`, time: 0, status: m[3] === 'OK' ? 'passed' : 'failed' }); continue; }
    const g = line.match(/^([\w .-]+?):\s+(OK|FAIL)\b/);
    if (g && g[1] !== 'ALL CHECKS') tests.push({ name: g[1], time: 0, status: g[2] === 'OK' ? 'passed' : 'failed' });
  }
  return { tests, summary: tests.length ? common.summarize(tests) : null };
}

// DEFAULT_GAME = r"C:\...\MudRunner" из скрипта сборки (или null).
function gameDir(text) {
  const m = String(text || '').match(/^DEFAULT_GAME\s*=\s*r?(["'])(.+?)\1/m);
  return m ? m[2] : null;
}

// opts: { files, read, signal, onProgress, runAsync, python, exists }
async function analyze(root, opts = {}) {
  const { files } = opts;
  const ciAll = files.includes('_shared/tdlib/ci_all.py') ? '_shared/tdlib/ci_all.py' : null;
  const build = files.includes('tools/build_mods.py') ? 'tools/build_mods.py' : null;
  const result = { lang: 'mods', found: !!(ciAll || build), notes: [] };
  if (!result.found) return result;
  const run = opts.runAsync || runAsync;
  const py = opts.python || pyRun.findPython(root);
  const env = Object.assign({}, process.env, pyRun.ENV);
  const copy = common.copyProject(root, { linkNodeModules: false });
  try {
    const tests = [];
    if (ciAll) {
      if (opts.onProgress) opts.onProgress('tests.mods');
      const r = await run(py.exe, [ciAll], { cwd: copy.dir, env, timeout: opts.timeout || 30 * 60000, signal: opts.signal });
      if (r.cancelled) { result.notes.push('cancelled'); return result; }
      if (r.error) { result.notes.push('no-python'); return result; }
      const p = parseCiAll(`${r.stdout}\n${r.stderr}`);
      tests.push(...p.tests);
      result.missing = pyRun.missingDeps(`${r.stdout}\n${r.stderr}`);
      if (!p.summary || p.summary.failed) result.output = `${r.stdout}\n${r.stderr}`.slice(-4000);
    }
    // Папка игры из DEFAULT_GAME скрипта сборки: её нет - сборку не запускаем, это окружение, а не
    // ошибка мода (ревью 30.10, Б2: MudRunner без игры давал «КРАСНЫЕ»).
    const game = build ? gameDir(opts.read ? opts.read(build) : null) : null;
    if (build && game && !(opts.exists || fs.existsSync)(game)) {
      result.notes.push('game-missing');
    } else if (build) {
      if (opts.onProgress) opts.onProgress('tests.build');
      const r = await run(py.exe, [build], { cwd: copy.dir, env, timeout: opts.timeout || 15 * 60000, signal: opts.signal });
      if (r.cancelled) { result.notes.push('cancelled'); return result; }
      const out = `${r.stdout}\n${r.stderr}`;
      // Сборке нужны файлы игры: нет игры - это не ошибка мода.
      if (r.code !== 0 && /not found|No such file|не найден|FileNotFoundError|Steam/i.test(out) && !/BUILD FAILED/.test(out)) {
        result.notes.push('game-missing');
      } else {
        tests.push({ name: `build: ${path.posix.basename(build)}`, time: r.ms / 1000, status: r.code === 0 ? 'passed' : 'failed' });
        if (r.code !== 0) result.output = out.slice(-4000);
      }
    }
    result.tests = tests;
    result.ran = tests.length > 0;
    result.summary = result.ran ? common.summarize(tests) : null;
    result.slow = [];
    return result;
  } finally {
    common.removeTmp(copy.base);
  }
}

module.exports = { analyze, parseCiAll, gameDir };
