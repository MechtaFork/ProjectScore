'use strict';
// Сведения о репозитории проекта: куда он выкладывается, где его Gitea, ветки.
// Только чтение: .git/config и команды git, которые ничего не пишут.

const path = require('path');
const { git, readText } = require('./files');
const { remotes, hostOf } = require('./projects');

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[\w-]+\.local)$/i;

// Имена репозитория на GitHub: tools/publish.conf (REPO=владелец/имя), скрипт публикации
// и все remote на github.com. У одной папки их бывает несколько (Хаб выкладывает пачку).
function githubRepos(root, files) {
  const out = [];
  for (const f of ['tools/publish.conf', 'tools/publish_github.sh', 'tools/publish-github.sh']) {
    if (!files.includes(f)) continue;
    const m = (readText(path.join(root, f)) || '').match(/^\s*REPO=["']?([\w.-]+)\/([\w.-]+?)(?:\.git)?["']?\s*$/m);
    if (m) out.push({ owner: m[1], name: m[2] });
  }
  for (const r of remotes(path.join(root, '.git'))) {
    const m = r.url.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
    if (m) out.push({ owner: m[1], name: m[2] });
  }
  const seen = new Set();
  return out.filter((r) => {
    const k = `${r.owner}/${r.name}`.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Ветки remote-tracking репозиториев GitHub (gh-Hub/main, github/main ...): то, что реально на GitHub.
function githubRefs(root) {
  const out = [];
  for (const r of remotes(path.join(root, '.git'))) {
    if (!/github\.com[/:]/i.test(r.url)) continue;
    for (const b of ['main', 'master']) {
      if (git(root, ['rev-parse', '--verify', '-q', `refs/remotes/${r.name}/${b}`]) !== null) { out.push(`${r.name}/${b}`); break; }
    }
  }
  return out;
}

function isPublished(root, files) {
  return githubRepos(root, files).length > 0;
}

// Gitea в домашней сети: { base, owner, name, remote } из remote с частным адресом.
function giteaRepo(root) {
  for (const r of remotes(path.join(root, '.git'))) {
    const host = hostOf(r.url);
    if (!host || !PRIVATE_HOST.test(host)) continue;
    const m = r.url.match(/^(https?:\/\/(?:[^@/]*@)?[^/]+)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
    if (m) return { base: m[1].replace(/\/\/[^@/]*@/, '//'), owner: m[2], name: m[3], remote: r.name };
  }
  return null;
}

function branchExists(root, name) {
  return git(root, ['rev-parse', '--verify', '-q', `refs/heads/${name}`]) !== null;
}

function headSha(root) {
  const out = git(root, ['rev-parse', 'HEAD']);
  return out === null ? null : out.trim();
}

function currentBranch(root) {
  const out = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  return out === null ? null : out.trim();
}

function lastCommitTime(root) {
  const out = git(root, ['log', '-1', '--format=%ct']);
  const n = out === null ? NaN : Number(out.trim());
  return Number.isFinite(n) && n > 0 ? n * 1000 : null;
}

// Работа идёт не в текущей ветке: другая локальная ветка впереди на >= minAhead коммитов, а в текущей
// мало файлов (ревью 30.10, Б6: TennisAi - main пуст, всё в dev / worktree wip). Возвращает имя ветки или null.
function workBranch(root, { minAhead = 5, maxFiles = 10 } = {}) {
  const cur = currentBranch(root);
  const files = git(root, ['ls-files']);
  if (files === null || files.split(/\r?\n/).filter(Boolean).length > maxFiles) return null;
  const heads = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  let best = null;
  for (const b of String(heads || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (b === cur) continue;
    const n = Number(String(git(root, ['rev-list', '--count', `HEAD..${b}`]) || '0').trim());
    if (n >= minAhead && (!best || n > best.n)) best = { b, n };
  }
  return best ? best.b : null;
}

module.exports = { githubRepos, githubRefs, isPublished, giteaRepo, branchExists, headSha, currentBranch, lastCommitTime, workBranch, PRIVATE_HOST };
