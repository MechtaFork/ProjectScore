'use strict';
// Запуск внешних программ: git, npm audit, gh, тесты проектов.
// Всегда без окна (windowsHide), с тайм-аутом; тяжёлые - с пониженным приоритетом
// (BelowNormal, дети процесса его наследуют). Убиваем только своё дерево по своему PID.
//
// Результат: { code, stdout, stderr, timedOut, error, ms }. error - программы нет или она
// не запустилась (ENOENT): анализатор тогда пишет «не проверено», а не ошибку.

const os = require('os');
const { spawn, spawnSync } = require('child_process');

// PROJECTSCORE_PRIORITY=idle - ещё ниже (агенты и ночные прогоны: Алексей работает за ПК).
const BELOW = process.env.PROJECTSCORE_PRIORITY === 'idle' ? os.constants.priority.PRIORITY_LOW : os.constants.priority.PRIORITY_BELOW_NORMAL;

function runSync(cmd, args, opts = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd,
    env: opts.env,
    input: opts.input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: opts.timeout || 60000,
    maxBuffer: opts.maxBuffer || 64 * 1024 * 1024,
    shell: !!opts.shell,
  });
  const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
  return {
    code: r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    timedOut,
    error: r.error && !timedOut ? (r.error.code || String(r.error.message)) : null,
    ms: Date.now() - t0,
  };
}

/* c8 ignore start - убивает дерево процессов Windows; в законах проверяется через runAsync с тайм-аутом */
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* уже нет */ } }
  }
}
/* c8 ignore stop */

// Асинхронный запуск с отменой: opts.signal (AbortSignal), opts.onLine(строка) - вывод по ходу.
function runAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let child;
    try {
      child = spawn(cmd, args, {
        cwd: opts.cwd, env: opts.env, windowsHide: true, shell: !!opts.shell, detached: process.platform !== 'win32',
      });
    } catch (e) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, error: e.code || e.message, ms: 0 });
      return;
    }
    if (opts.lowPriority !== false && child.pid) {
      try { os.setPriority(child.pid, BELOW); } catch { /* процесс уже вышел */ }
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    let error = null;
    const max = opts.maxBuffer || 32 * 1024 * 1024;
    let pending = '';
    const onData = (chunk) => {
      const s = chunk.toString('utf8');
      if (stdout.length < max) stdout += s;
      if (opts.onLine) {
        pending += s;
        const parts = pending.split(/\r?\n/);
        pending = parts.pop();
        for (const p of parts) opts.onLine(p);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (c) => { if (stderr.length < max) stderr += c.toString('utf8'); });
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, opts.timeout || 600000);
    const abort = () => { cancelled = true; killTree(child.pid); };
    if (opts.signal) {
      if (opts.signal.aborted) abort();
      else opts.signal.addEventListener('abort', abort, { once: true });
    }
    child.on('error', (e) => { error = e.code || e.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', abort);
      if (opts.onLine && pending) opts.onLine(pending);
      resolve({ code, stdout, stderr, timedOut, cancelled, error, ms: Date.now() - t0, pid: child.pid });
    });
  });
}

module.exports = { runSync, runAsync, killTree };
