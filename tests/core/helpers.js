'use strict';
// Общее для тестов: хэш дерева файлов, временные папки и git-репо из образцов.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const FIXTURES = path.join(__dirname, '..', 'fixtures');

// Хэш всех файлов дерева (путь + размер + содержимое + время изменения).
function treeHash(root) {
  const h = crypto.createHash('sha256');
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { h.update(`d:${r}\n`); walk(full, r); } else {
        const st = fs.statSync(full);
        h.update(`f:${r}:${st.size}:${st.mtimeMs}\n`);
        h.update(fs.readFileSync(full));
      }
    }
  };
  walk(root, '');
  return h.digest('hex');
}

function tmpDir(prefix = 'ps-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function copyDir(src, dst) {
  fs.cpSync(src, dst, { recursive: true });
  return dst;
}

function git(dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

// Копия образца как git-репо с одним коммитом и тегами.
function fixtureRepo(name, tags = [], dst = null) {
  const dir = dst || path.join(tmpDir(), name);
  copyDir(path.join(FIXTURES, name), dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  for (const t of tags) git(dir, 'tag', t);
  return dir;
}

function writeFiles(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  return root;
}

function rm(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* временная папка */ }
}

// Настройки оценки для тестов: без сети, без npm audit, своя пустая папка памяти.
const QUIET_MEMORY = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-mem-'));
const QUIET_SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-shots-'));
const QUIET_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-data-'));
// Пустые папки настроек убираются при выходе: иначе каждый прогон файла тестов оставлял три папки во временной.
process.on('exit', () => { for (const d of [QUIET_MEMORY, QUIET_SHOTS, QUIET_DATA]) rm(d); });
const QUIET = Object.freeze({ network: false, audit: false, memoryRoot: QUIET_MEMORY, giteaTokenFile: null, steamDir: null, shotsRoot: QUIET_SHOTS, dataDir: QUIET_DATA });

module.exports = { QUIET, FIXTURES, treeHash, tmpDir, copyDir, git, fixtureRepo, writeFiles, rm };
