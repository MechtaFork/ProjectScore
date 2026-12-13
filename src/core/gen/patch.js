'use strict';
// Патч и ветка для предложенных тестов (задание 83).
//   makePatch - текст в формате git diff: новые файлы (или замена целиком), `git apply` его берёт;
//   toBranch  - по кнопке: ветка tests/score-<дата> в репо проекта с одним коммитом поверх HEAD.
//               Рабочая папка и индекс проекта не трогаются: blob, дерево и коммит пишутся через
//               временный индекс (GIT_INDEX_FILE), ветка создаётся, только если её ещё нет.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runSync } = require('../run');

function splitLines(text) {
  if (text === '') return [];
  const lines = String(text).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// files: [{ path, content }], old(path) -> текст в проекте или null.
function makePatch(files, old = () => null) {
  const out = [];
  for (const f of files.slice().sort((a, b) => a.path.localeCompare(b.path))) {
    const p = f.path.replace(/\\/g, '/');
    const before = old(p);
    const now = splitLines(f.content);
    const noEol = f.content !== '' && !f.content.endsWith('\n');
    out.push(`diff --git a/${p} b/${p}`);
    if (before === null || before === undefined) {
      out.push('new file mode 100644');
      if (!now.length) continue;   // пустой новый файл - только заголовок, как у git
      out.push('--- /dev/null');
      out.push(`+++ b/${p}`);
      out.push(`@@ -0,0 +1,${now.length} @@`);
    } else {
      const was = splitLines(before);
      out.push(`--- a/${p}`);
      out.push(`+++ b/${p}`);
      out.push(`@@ -${was.length ? 1 : 0},${was.length} +${now.length ? 1 : 0},${now.length} @@`);
      for (const l of was) out.push(`-${l}`);
      if (before !== '' && !before.endsWith('\n')) out.push('\\ No newline at end of file');
    }
    for (const l of now) out.push(`+${l}`);
    if (noEol) out.push('\\ No newline at end of file');
  }
  return out.length ? `${out.join('\n')}\n` : '';
}

const BRANCH_RE = /^tests\/score-\d{4}-\d{2}-\d{2}(-\d+)?$/;

function branchName(date = new Date(), taken = () => false) {
  const d = date.toISOString().slice(0, 10);
  let name = `tests/score-${d}`;
  for (let i = 2; taken(name) && i < 100; i++) name = `tests/score-${d}-${i}`;
  return name;
}

// Ветка с тестами. Возвращает { ok, branch, commit } или { ok: false, error }.
function toBranch(root, files, opts = {}) {
  const run = opts.runSync || runSync;
  const git = (args, extra = {}) => run('git', args, Object.assign({ cwd: root, timeout: 60000 }, extra));
  if (!fs.existsSync(path.join(root, '.git'))) return { ok: false, error: 'not-a-git-repo' };
  const head = git(['rev-parse', '--verify', 'HEAD']);
  if (head.code !== 0) return { ok: false, error: 'no-head' };
  const exists = (name) => git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).code === 0;
  const branch = branchName(opts.date || new Date(), exists);
  if (!BRANCH_RE.test(branch) || exists(branch)) return { ok: false, error: 'branch-exists' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'projectscore-branch-'));
  const env = Object.assign({}, process.env, { GIT_INDEX_FILE: path.join(tmp, 'index') });
  try {
    if (git(['read-tree', head.stdout.trim()], { env }).code !== 0) return { ok: false, error: 'read-tree' };
    for (const f of files) {
      const blob = git(['hash-object', '-w', '--stdin'], { input: f.content });
      if (blob.code !== 0) return { ok: false, error: 'hash-object' };
      const p = f.path.replace(/\\/g, '/');
      if (git(['update-index', '--add', '--cacheinfo', `100644,${blob.stdout.trim()},${p}`], { env }).code !== 0) return { ok: false, error: 'update-index' };
    }
    const tree = git(['write-tree'], { env });
    if (tree.code !== 0) return { ok: false, error: 'write-tree' };
    const who = ['-c', `user.name=${opts.name || 'ProjectScore'}`, '-c', `user.email=${opts.email || 'projectscore@localhost'}`];
    const local = (k) => { const r = git(['config', '--get', k]); return r.code === 0 ? r.stdout.trim() : null; };
    const id = local('user.name') && local('user.email') ? [] : who;
    const msg = opts.message || `ProjectScore: ${files.length} test file(s) written without AI, each catches a mutant`;
    const commit = git([...id, 'commit-tree', tree.stdout.trim(), '-p', head.stdout.trim(), '-m', msg]);
    if (commit.code !== 0) return { ok: false, error: 'commit-tree' };
    const sha = commit.stdout.trim();
    if (git(['update-ref', `refs/heads/${branch}`, sha, '']).code !== 0) return { ok: false, error: 'update-ref' };
    return { ok: true, branch, commit: sha };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* временная папка */ }
  }
}

module.exports = { makePatch, toBranch, branchName, splitLines, BRANCH_RE };
