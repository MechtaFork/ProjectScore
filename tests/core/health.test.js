'use strict';
// Законы блоков без баллов: здоровье репозитория и память проекта.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const health = require('../../src/core/analyzers/health');
const { tmpDir, rm, writeFiles, git, treeHash } = require('./helpers');
const { spawnSync } = require('child_process');

const DAY = 24 * 3600;
const status = (block, id) => block.checks.find((c) => c.id === id).status;

function repo(files = { 'a.txt': 'a\n' }) {
  const dir = tmpDir('ps-health-');
  writeFiles(dir, files);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first working version of the app');
  return dir;
}

function commitAt(dir, msg, unix) {
  const env = Object.assign({}, process.env, { GIT_AUTHOR_DATE: `${unix} +0000`, GIT_COMMITTER_DATE: `${unix} +0000` });
  const r = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', msg], { cwd: dir, env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
}

const noMem = { memoryRoot: null };

test('law: vague commit subjects are recognised, clear ones are not', () => {
  fc.assert(fc.property(fc.constantFrom('fix', 'WIP', 'update', 'tmp', '...', 'правки', 'asdf'), (s) => {
    assert.ok(health.VAGUE_RE.test(s));
  }), { numRuns: 30, seed: 7 });
  for (const s of ['Ранний выход из меню при Esc', 'Fix crash when the folder is missing']) assert.ok(!health.VAGUE_RE.test(s));
});

test('commits: one in five vague is fine, more is a V with examples', () => {
  const dir = repo();
  try {
    for (let i = 0; i < 4; i++) git(dir, 'commit', '-q', '--allow-empty', '-m', `Clear change number ${i} for the user`);
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix');
    assert.strictEqual(status(health.analyze(dir, noMem).health, 'commits'), 'ok');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'wip');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'wip');
    const h = health.analyze(dir, noMem).health;
    const f = h.findings.find((x) => x.rule === 'health.commits');
    assert.strictEqual(f.params.count, 3);
    assert.strictEqual(f.params.total, 8);
    assert.match(f.params.examples, /«wip»/);
  } finally { rm(dir); }
});

test('big files: a 6 MB file stays in history after deletion', () => {
  const dir = repo();
  try {
    fs.writeFileSync(path.join(dir, 'model.bin'), Buffer.alloc(6 * 1024 * 1024, 7));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'add model');
    git(dir, 'rm', '-q', 'model.bin');
    git(dir, 'commit', '-qm', 'remove model');
    const f = health.analyze(dir, noMem).health.findings.find((x) => x.rule === 'health.bigFiles');
    assert.strictEqual(f.level, 'B');
    assert.match(f.params.list, /model\.bin \(6\.0 MB\)/);
  } finally { rm(dir); }
});

test('branches: unmerged and older than three weeks - forgotten; fresh or merged - fine', () => {
  const dir = repo();
  const now = Math.floor(Date.now() / 1000);
  try {
    git(dir, 'checkout', '-q', '-b', 'old-idea');
    commitAt(dir, 'An old idea that was never finished', now - 40 * DAY);
    git(dir, 'checkout', '-q', 'main');
    git(dir, 'checkout', '-q', '-b', 'fresh-idea');
    commitAt(dir, 'A fresh idea', now - DAY);
    git(dir, 'checkout', '-q', 'main');
    git(dir, 'branch', 'merged-one');
    const f = health.analyze(dir, noMem).health.findings.find((x) => x.rule === 'health.branches');
    assert.strictEqual(f.params.count, 1);
    assert.strictEqual(f.params.list, 'old-idea');
  } finally { rm(dir); }
});

test('worktrees: missing folder or merged branch - forgotten', () => {
  const dir = repo();
  const wt = tmpDir('ps-wt-');
  try {
    assert.strictEqual(status(health.analyze(dir, noMem).health, 'worktrees'), 'na');
    git(dir, 'worktree', 'add', '-q', path.join(wt, 'work'), '-b', 'work');
    assert.strictEqual(status(health.analyze(dir, noMem).health, 'worktrees'), 'fail', 'branch "work" is merged (same commit as main)');
    git(dir, '-C', path.join(wt, 'work'), 'commit', '-q', '--allow-empty', '-m', 'Work in progress on a new screen');
    assert.strictEqual(status(health.analyze(dir, noMem).health, 'worktrees'), 'ok');
    rm(path.join(wt, 'work'));
    const f = health.analyze(dir, noMem).health.findings.find((x) => x.rule === 'health.worktrees');
    assert.strictEqual(f.params.list, 'work');
  } finally { rm(dir); rm(wt); }
});

test('uncommitted: changed tracked files B, untracked V', () => {
  const dir = repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  try {
    assert.strictEqual(status(health.analyze(dir, noMem).health, 'clean'), 'ok');
    writeFiles(dir, { 'a.txt': 'changed\n', 'new1.txt': 'x', 'new2.txt': 'y' });
    const h = health.analyze(dir, noMem).health;
    assert.deepStrictEqual(h.findings.filter((x) => x.rule.startsWith('health.dirty') || x.rule === 'health.untracked').map((x) => [x.rule, x.level, x.params.count]),
      [['health.dirty', 'B', 1], ['health.untracked', 'V', 2]]);
  } finally { rm(dir); }
});

test('law: read only - git status does not rewrite the index even when file times changed', () => {
  const dir = repo({ 'a.txt': 'a\n' });
  try {
    const t = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(dir, 'a.txt'), t, t);
    const before = treeHash(dir);
    health.analyze(dir, noMem);
    assert.strictEqual(treeHash(dir), before);
  } finally { rm(dir); }
});

test('not a git repo: health is not needed', () => {
  const dir = tmpDir();
  try {
    const r = health.analyze(dir, noMem);
    assert.ok(r.health.checks.every((c) => c.status === 'na'));
    assert.strictEqual(r.health.findings.length, 0);
  } finally { rm(dir); }
});

// ---------- Память проекта ----------

function memSetup(text, modified) {
  const base = tmpDir('ps-mem-');
  const projects = path.join(base, 'Projects');
  const dir = path.join(projects, 'Apps', 'CoolApp');
  fs.mkdirSync(dir, { recursive: true });
  writeFiles(dir, { 'a.txt': 'a\n' });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'first version of the cool app');
  const memoryRoot = path.join(base, 'claude');
  const mem = path.join(memoryRoot, 'C--x', 'memory');
  fs.mkdirSync(mem, { recursive: true });
  if (text !== null) {
    fs.writeFileSync(path.join(mem, 'coolapp-project.md'), `---\nname: coolapp-project\ndescription: "CoolApp"\nmetadata:\n  modified: ${modified}\n---\n\n${text}\n`);
  }
  fs.writeFileSync(path.join(mem, 'MEMORY.md'), '- [CoolApp](coolapp-project.md)\n');
  fs.writeFileSync(path.join(mem, 'other.md'), '---\nname: other\ndescription: something else\n---\n');
  const catalogFile = path.join(base, 'catalog.json');
  fs.writeFileSync(catalogFile, JSON.stringify([{ name: 'Cool', local: 'Projects/Apps/CoolApp' }]));
  return { base, dir, opts: { memoryRoot, catalogFile, projectsRoot: projects } };
}

test('memory: fresh file with a continue point and a catalog line - all fine', () => {
  const s = memSetup('Точка продолжения: этап 2.', new Date(Date.now() + 60000).toISOString());
  try {
    const m = health.analyze(s.dir, s.opts).memory;
    assert.deepStrictEqual(m.checks.map((c) => `${c.id}:${c.status}`), ['memFile:ok', 'memFresh:ok', 'memPoint:ok', 'catalog:ok']);
    assert.strictEqual(m.checks[0].note.ru, 'coolapp-project.md');
  } finally { rm(s.base); }
});

test('memory: old file without a continue point; project missing in the catalog', () => {
  const s = memSetup('Просто заметки.', '2026-01-01T00:00:00.000Z');
  try {
    fs.writeFileSync(s.opts.catalogFile, JSON.stringify([{ name: 'Other', local: 'Projects/Apps/Other' }]));
    const m = health.analyze(s.dir, s.opts).memory;
    assert.deepStrictEqual(m.findings.map((f) => f.rule), ['memory.stale', 'memory.noPoint', 'memory.catalog']);
    assert.ok(m.findings[0].params.days > 3);
  } finally { rm(s.base); }
});

test('memory: no file, no memory folder, project outside Projects', () => {
  const s = memSetup(null, '');
  try {
    let m = health.analyze(s.dir, s.opts).memory;
    assert.deepStrictEqual(m.findings.map((f) => f.rule), ['memory.missing']);
    m = health.analyze(s.dir, Object.assign({}, s.opts, { memoryRoot: path.join(s.base, 'nope') })).memory;
    assert.strictEqual(status(m, 'memFile'), 'skip');
    m = health.analyze(s.dir, Object.assign({}, s.opts, { projectsRoot: path.join(s.base, 'Elsewhere') })).memory;
    assert.strictEqual(status(m, 'catalog'), 'na');
    m = health.analyze(s.dir, Object.assign({}, s.opts, { catalogFile: path.join(s.base, 'none.json') })).memory;
    assert.strictEqual(status(m, 'catalog'), 'skip');
  } finally { rm(s.base); }
});

test('findMemory: exact "<name>-project.md" beats a mention in a description', () => {
  const d = tmpDir();
  try {
    const a = path.join(d, 'notes.md');
    const b = path.join(d, 'tool-project.md');
    fs.writeFileSync(a, '---\nname: notes\ndescription: about Tool and more\nmodified: 2026-10-20\n---\n');
    fs.writeFileSync(b, '---\nname: tool-project\ndescription: x\nmodified: 2026-01-01\n---\n');
    assert.strictEqual(health.findMemory([a, b], ['Tool']).file, b);
    const c = path.join(d, 'tool-notes.md');
    fs.writeFileSync(c, '---\nname: tool-notes\ndescription: x\nmodified: 2026-10-24\n---\n');
    assert.strictEqual(health.findMemory([c, b], ['Tool']).file, b, 'exact name wins over a newer file that only contains the name');
    assert.strictEqual(health.findMemory([a], ['Tool']).score, 1);
    assert.strictEqual(health.findMemory([a, b], ['zz']), null);
    assert.deepStrictEqual(health.frontmatter('no frontmatter'), {});
  } finally { rm(d); }
});
