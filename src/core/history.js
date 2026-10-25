'use strict';
// История оценок (этап 9): каждая оценка - строка JSON в <данные>/history/<проект>.jsonl.
// Папка данных - %LOCALAPPDATA%\ProjectScore (или PROJECTSCORE_DATA). Из Bash пакета
// Claude запись в %LOCALAPPDATA% виртуализуется - у Алексея при обычном запуске сервера
// всё ложится в настоящую папку.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./settings');
const { versionSources } = require('./versions');
const { listFiles } = require('./files');

function slug(projectPath) {
  const base = path.basename(projectPath).toLowerCase().replace(/[^\w.-]+/g, '_').slice(0, 40) || 'project';
  const h = crypto.createHash('sha1').update(path.resolve(projectPath).toLowerCase()).digest('hex').slice(0, 8);
  return `${base}-${h}`;
}

function historyDir(opts = {}) {
  return path.join(opts.dataDir || dataDir(opts.env), 'history');
}

// Версия проекта для подписи точки на графике (самая новая из мест, где она записана).
function projectVersion(root) {
  try {
    const list = versionSources(root, listFiles(root)).filter((s) => s.kind === 'app').map((s) => s.version);
    const { cmpVersion } = require('./versions');
    return list.sort(cmpVersion).pop() || null;
  } catch {
    return null;
  }
}

// Короткая запись оценки: то, что нужно для графиков и рейтинга.
function entry(report) {
  const tests = report.sections.find((s) => s.id === 'tests') || {};
  const runs = tests.runs || [];
  const sum = runs.reduce((a, r) => (r.summary ? { total: a.total + r.summary.total, time: a.time + (r.summary.time || 0) } : a), { total: 0, time: 0 });
  return {
    date: report.date,
    version: report.projectVersion || null,
    overall: report.overall.score,
    checkedWeight: report.overall.checkedWeight,
    sections: Object.fromEntries(report.sections.map((s) => [s.id, s.score])),
    counts: report.counts,
    deep: !!report.deep,
    tests: runs.length ? { total: sum.total, time: Math.round(sum.time * 10) / 10 } : { declared: (tests.facts && tests.facts.count) || 0 },
  };
}

function save(report, opts = {}) {
  const dir = historyDir(opts);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(report.project.path)}.jsonl`);
  fs.appendFileSync(file, `${JSON.stringify(Object.assign({ path: report.project.path }, entry(report)))}\n`);
  return file;
}

// Все оценки проекта по порядку; битые строки пропускаются (файл мог оборваться).
function load(projectPath, opts = {}) {
  const file = path.join(historyDir(opts), `${slug(projectPath)}.jsonl`);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* битая строка */ }
  }
  return out.slice(-(opts.limit || 500));
}

module.exports = { save, load, entry, slug, historyDir, projectVersion };
