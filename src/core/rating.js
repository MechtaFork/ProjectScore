'use strict';
// Рейтинг «все мои» (этап 9): быстрая оценка каждого проекта из списка (без сети и без
// прогонов - иначе это часы), по одному, с прогрессом и отменой. Итог сохраняется в
// <данные>/rating-latest.json, каждая оценка - ещё и в историю проекта.

const fs = require('fs');
const path = require('path');
const { scoreProject } = require('./report');
const { listProjects } = require('./projects');
const { dataDir } = require('./settings');
const history = require('./history');

const LANG_BY_EXT = { '.py': 'Python', '.js': 'JS', '.mjs': 'JS', '.cjs': 'JS', '.ts': 'JS', '.cs': 'C#', '.lua': 'Lua' };

// Языки проекта по плиткам раздела «Код» (доля строк от 10 %).
function languages(report) {
  const code = report.sections.find((s) => s.id === 'code');
  const tiles = (code && code.tiles) || [];
  const lines = new Map();
  for (const t of tiles) {
    const l = LANG_BY_EXT[path.extname(t.file).toLowerCase()];
    if (l) lines.set(l, (lines.get(l) || 0) + t.lines);
  }
  const total = [...lines.values()].reduce((a, b) => a + b, 0);
  return [...lines].filter(([, n]) => n >= total * 0.1).sort((a, b) => b[1] - a[1]).map(([l]) => l);
}

function row(p, report) {
  return {
    path: p.path, rel: p.rel, name: p.name, title: p.title, group: p.group,
    langs: languages(report),
    overall: report.overall.score,
    checkedWeight: report.overall.checkedWeight,
    sections: Object.fromEntries(report.sections.map((s) => [s.id, s.score])),
    counts: report.counts,
  };
}

function ratingFile(opts = {}) {
  return path.join(opts.dataDir || dataDir(opts.env), 'rating-latest.json');
}

// opts: { settings, signal, progress(step, extra), score (для тестов), saveHistory }
async function rateAll(settings, opts = {}) {
  const projects = listProjects(settings);
  const rows = [];
  const errors = [];
  const score = opts.score || ((dir) => scoreProject(dir, Object.assign({}, settings, { quick: true })));
  for (let i = 0; i < projects.length; i++) {
    if (opts.signal && opts.signal.aborted) break;
    const p = projects[i];
    if (opts.progress) opts.progress('rating.project', { i: i + 1, n: projects.length, name: p.title });
    try {
      const rep = score(p.path);
      rows.push(row(p, rep));
      if (opts.saveHistory !== false) history.save(rep, settings);
    } catch (e) {
      errors.push({ path: p.path, error: String(e.message || e) });
    }
    await new Promise((r) => setImmediate(r));
  }
  const result = { date: new Date().toISOString(), total: projects.length, done: rows.length, cancelled: !!(opts.signal && opts.signal.aborted), rows, errors };
  try {
    fs.mkdirSync(path.dirname(ratingFile(settings)), { recursive: true });
    fs.writeFileSync(ratingFile(settings), JSON.stringify(result));
  } catch { /* рейтинг всё равно вернётся странице */ }
  return result;
}

function lastRating(settings = {}) {
  try { return JSON.parse(fs.readFileSync(ratingFile(settings), 'utf8')); } catch { return null; }
}

module.exports = { rateAll, lastRating, languages, row, ratingFile };
