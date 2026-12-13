'use strict';
// Чтение проекта. Только чтение: ни одной записи в папку проекта, git - только
// команды, которые ничего не меняют (ls-files, tag -l).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Папки, которые никогда не смотрим при обходе без git.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'bin', 'obj', '.venv', 'venv',
  '__pycache__', 'coverage', 'test-results', 'playwright-report', '.pytest_cache', 'wip', '.vs', '.idea']);
// Образцы для тестов самого проекта: в них правила нарушены нарочно.
const FIXTURE_RE = /(^|\/)(tests?|__tests__)\/fixtures\//;
// Сторонний код, который проект только носит с собой.
const VENDOR_RE = /(^|\/)(node_modules|vendor|third_party|external)\//;

function git(dir, args) {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', ...args], {
    cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error || r.status !== 0) return null;
  return r.stdout;
}

function isGitRepo(dir) {
  return fs.existsSync(path.join(dir, '.git'));
}

function walk(root, rel, out, depth) {
  if (depth > 12) return;
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(root, r, out, depth + 1);
    } else if (e.isFile()) {
      out.push(r);
    }
  }
}

// Список файлов проекта (пути через «/», от корня). В git-репо - только файлы под git:
// так в проверку не попадают сборки и мусор, которые не уходят на GitHub.
function listFiles(dir) {
  if (isGitRepo(dir)) {
    const out = git(dir, ['ls-files', '-z']);
    if (out !== null) {
      return out.split('\0').filter(Boolean)
        .filter((f) => fs.existsSync(path.join(dir, f)))
        .sort();
    }
  }
  const out = [];
  walk(dir, '', out, 0);
  return out.sort();
}

function gitTags(dir) {
  if (!isGitRepo(dir)) return [];
  const out = git(dir, ['tag', '-l']);
  return out === null ? [] : out.split(/\r?\n/).filter(Boolean);
}

// Теги самого проекта: тег на коммите, где корневой package.json - ДРУГОЙ пакет (Хаб публикует
// свои приложения отдельными репо и ставит им теги v1.0.1 ...), - не тег проекта (ревью 30.10, Б22).
function pkgName(text) {
  try { const j = JSON.parse(String(text).replace(/^﻿/, '')); return j && typeof j.name === 'string' ? j.name : null; } catch { return null; }
}
function ownTags(dir, tags = gitTags(dir)) {
  let txt = '';
  try { txt = fs.readFileSync(path.join(dir, 'package.json'), 'utf8'); } catch { txt = ''; }
  const own = pkgName(txt);
  if (!own || tags.length > 300) return tags;
  return tags.filter((t) => {
    const out = git(dir, ['show', `${t}:package.json`]);
    const name = out === null ? null : pkgName(out);
    return !name || name === own;
  });
}

// Текст файла: без BOM, строки без концов строк. Двоичный или большой файл - null.
function readText(file, maxBytes = 4 * 1024 * 1024) {
  let buf;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > maxBytes) return null;
    buf = fs.readFileSync(file);
  } catch { return null; }
  if (buf.includes(0)) return null;
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

function lines(text) {
  return text.split(/\r\n|\n|\r/);
}

module.exports = { listFiles, gitTags, ownTags, readText, lines, isGitRepo, git, FIXTURE_RE, VENDOR_RE, SKIP_DIRS };
