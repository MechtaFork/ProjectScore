'use strict';
// Замеры своего дочернего процесса: память (рабочий набор), хэндлы, время процессора.
// Windows - одним вызовом PowerShell; Linux - /proc. Только по своему PID.

const fs = require('fs');
const { runSync } = require('../run');

// { memMB, handles, cpuSec } или null, если процесса уже нет.
function stats(pid, run = runSync) {
  if (process.platform === 'win32') {
    const r = run('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { '{0}|{1}|{2}' -f $p.WorkingSet64, $p.HandleCount, $p.TotalProcessorTime.TotalSeconds }`], { timeout: 15000 });
    const m = String(r.stdout || '').trim().match(/^(\d+)\|(\d+)\|([\d.,]+)/);
    if (!m) return null;
    return { memMB: Math.round((Number(m[1]) / 1048576) * 10) / 10, handles: Number(m[2]), cpuSec: Number(m[3].replace(',', '.')) };
  }
  /* c8 ignore start - Linux; ProjectScore и раннер CI работают на Windows */
  try {
    const st = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const rss = Number((st.match(/VmRSS:\s+(\d+)/) || [])[1] || 0);
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
    const fds = fs.readdirSync(`/proc/${pid}/fd`).length;
    return { memMB: Math.round((rss / 1024) * 10) / 10, handles: fds, cpuSec: (Number(stat[13]) + Number(stat[14])) / 100 };
  } catch {
    return null;
  }
  /* c8 ignore stop */
}

// Наклон прямой по точкам (метод наименьших квадратов): на сколько растёт за один запуск.
function slope(points) {
  const n = points.length;
  if (n < 2) return 0;
  const xs = points.map((_, i) => i);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = points.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (points[i] - my); den += (xs[i] - mx) ** 2; }
  return den === 0 ? 0 : num / den;
}

// Растёт ли ряд: наклон больше 1 % от начала за запуск и всего прибавилось больше 15 %.
// Первые две точки (прогрев: кэши, JIT) не считаются.
function grows(points, opts = {}) {
  const p = points.slice(opts.warmup === undefined ? 2 : opts.warmup);
  if (p.length < 5) return false;
  const base = Math.max(1e-9, Math.min(...p.slice(0, 3)));
  const s = slope(p);
  return s > base * (opts.perStep || 0.01) && (p[p.length - 1] - p[0]) > base * (opts.total || 0.15);
}

module.exports = { stats, slope, grows };
