'use strict';
// Список проектов: git-репозитории в папке проектов (по умолчанию до 3 уровней вглубь).
// Пропускаем: служебные папки (node_modules, wip ...), папки из settings.skip
// (Python/programms), рабочие копии git worktree (.git - файл, а не папка), пустые репо
// без коммитов и чужие клоны - репо, у которых remote ведёт не к владельцу и не в
// домашнюю сеть (Gitea на ПК). Репо без remote остаются: это свои локальные проекты.

const fs = require('fs');
const path = require('path');
const { SKIP_DIRS } = require('./files');

const PRIVATE_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[\w-]+\.local|[\w-]+)$/i;

function readFileSafe(f) {
  try { return fs.readFileSync(f, 'utf8'); } catch { return null; }
}

// Адреса remote из .git/config.
function remotes(gitDir) {
  const cfg = readFileSafe(path.join(gitDir, 'config'));
  if (!cfg) return [];
  const out = [];
  let name = null;
  for (const line of cfg.split(/\r?\n/)) {
    const sec = line.match(/^\s*\[remote\s+"([^"]+)"\]/);
    if (sec) { name = sec[1]; continue; }
    if (/^\s*\[/.test(line)) { name = null; continue; }
    const url = line.match(/^\s*url\s*=\s*(.+?)\s*$/);
    if (name && url) out.push({ name, url: url[1] });
  }
  return out;
}

function hostOf(url) {
  const m = url.match(/^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)/i) || url.match(/^[^@\s]+@([^:]+):/);
  return m ? m[1] : null;
}

// own - свой (владелец из owners или домашняя сеть), none - без remote, foreign - чужой.
function ownership(list, owners) {
  if (list.length === 0) return 'none';
  const low = owners.map((o) => o.toLowerCase());
  for (const r of list) {
    const host = hostOf(r.url);
    if (host && /github\.com$/i.test(host)) {
      const m = r.url.match(/github\.com[/:]([^/]+)\//i);
      if (m && low.includes(m[1].toLowerCase())) return 'own';
      continue;
    }
    if (host && PRIVATE_HOST_RE.test(host)) return 'own';
    if (!host && fs.existsSync(r.url)) return 'own';
  }
  return 'foreign';
}

function hasCommits(gitDir) {
  const head = readFileSafe(path.join(gitDir, 'HEAD'));
  if (!head) return false;
  const ref = head.match(/^ref:\s*(\S+)/);
  if (!ref) return /^[0-9a-f]{40}/.test(head.trim());
  if (fs.existsSync(path.join(gitDir, ...ref[1].split('/')))) return true;
  const packed = readFileSafe(path.join(gitDir, 'packed-refs'));
  return !!packed && packed.includes(ref[1]);
}

function loadCatalog(file) {
  const text = file ? readFileSafe(file) : null;
  if (!text) return new Map();
  let list;
  try { list = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { return new Map(); }
  if (!Array.isArray(list)) return new Map();
  const map = new Map();
  for (const p of list) {
    if (!p || typeof p.local !== 'string') continue;
    map.set(p.local.replace(/\\/g, '/').toLowerCase(), p);
  }
  return map;
}

// settings: { projectsRoot, owners, skip, catalogFile }; depth - сколько уровней смотреть.
function listProjects(settings, depth = 3) {
  const root = path.resolve(settings.projectsRoot);
  const skip = new Set((settings.skip || []).map((s) => s.replace(/\\/g, '/').toLowerCase()));
  const catalog = loadCatalog(settings.catalogFile);
  const catalogBase = path.basename(root);
  const out = [];
  const visit = (dir, rel, level) => {
    if (level > depth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (skip.has(r.toLowerCase())) continue;
      const full = path.join(dir, e.name);
      const gitPath = path.join(full, '.git');
      let st = null;
      try { st = fs.statSync(gitPath); } catch { st = null; }
      if (st && st.isDirectory() && hasCommits(gitPath)) {
        const rem = remotes(gitPath);
        const owner = ownership(rem, settings.owners || []);
        if (owner !== 'foreign') {
          const cat = catalog.get(`${catalogBase}/${r}`.toLowerCase());
          out.push({
            path: full,
            rel: r,
            name: cat ? cat.name : e.name,
            title: cat ? (cat.title_ru || cat.name) : e.name,
            group: cat ? cat.group || '' : r.split('/')[0],
            stack: cat ? cat.stack || '' : '',
            remote: owner,
          });
        }
      }
      visit(full, r, level + 1);
    }
  };
  visit(root, '', 1);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

module.exports = { listProjects, remotes, ownership, hostOf, hasCommits, loadCatalog };
