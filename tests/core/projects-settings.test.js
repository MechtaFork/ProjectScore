'use strict';
// Список проектов и настройки.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const { listProjects, ownership, hostOf, loadCatalog, hasCommits } = require('../../src/core/projects');
const settings = require('../../src/core/settings');
const { tmpDir, fixtureRepo, writeFiles, rm, git, treeHash } = require('./helpers');

function repo(root, rel, remote) {
  const dir = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fixtureRepo('good', [], dir);
  if (remote) git(dir, 'remote', 'add', 'origin', remote);
  return dir;
}

test('project list: own repos in, foreign clones, programms, worktrees, empty repos and node_modules out', () => {
  const base = tmpDir();
  const root = path.join(base, 'Projects');
  try {
    repo(root, 'Apps/Mine', 'http://192.168.1.20:3000/me/Mine.git');
    repo(root, 'Apps/OnGithub', 'https://github.com/ALEXalesha/OnGithub.git');
    repo(root, 'Apps/Local', null);
    repo(root, 'Web/Foreign', 'https://github.com/someone-else/Foreign.git');
    repo(root, 'Python/programms/Old', null);
    repo(root, 'Apps/Mine/node_modules/dep', null);
    repo(root, 'Deep/a/b/c/TooDeep', null);
    // git worktree: .git - файл
    writeFiles(root, { 'Apps/Mine-wip/.git': 'gitdir: ../Mine/.git/worktrees/x\n', 'Apps/Mine-wip/README.md': '# wip\n' });
    // пустой репо без коммитов
    fs.mkdirSync(path.join(root, 'Apps', 'Empty'), { recursive: true });
    git(path.join(root, 'Apps', 'Empty'), 'init', '-q');
    writeFiles(base, { 'catalog.json': JSON.stringify([{ name: 'MineApp', title_ru: 'Моё', group: 'Приложения', stack: 'JS', local: 'Projects\\Apps\\Mine' }]) });

    const before = treeHash(root);
    const list = listProjects({ projectsRoot: root, owners: ['ALEXalesha'], skip: ['Python/programms'], catalogFile: path.join(base, 'catalog.json') });
    assert.strictEqual(treeHash(root), before, 'listing must not change anything');
    assert.deepStrictEqual(list.map((p) => p.rel), ['Apps/Local', 'Apps/Mine', 'Apps/OnGithub']);
    const mine = list.find((p) => p.rel === 'Apps/Mine');
    assert.strictEqual(mine.title, 'Моё');
    assert.strictEqual(mine.name, 'MineApp');
    assert.strictEqual(mine.remote, 'own');
    assert.strictEqual(list.find((p) => p.rel === 'Apps/Local').remote, 'none');
    assert.strictEqual(list.find((p) => p.rel === 'Apps/Local').group, 'Apps');
  } finally { rm(base); }
});

test('ownership: owner on GitHub, home network, local path; others are foreign', () => {
  const own = ['ALEXalesha'];
  assert.strictEqual(ownership([], own), 'none');
  assert.strictEqual(ownership([{ url: 'https://github.com/alexalesha/X.git' }], own), 'own');
  assert.strictEqual(ownership([{ url: 'git@github.com:ALEXalesha/X.git' }], own), 'own');
  assert.strictEqual(ownership([{ url: 'https://github.com/other/X.git' }], own), 'foreign');
  assert.strictEqual(ownership([{ url: 'http://10.0.0.5:3000/u/X.git' }], own), 'own');
  assert.strictEqual(ownership([{ url: 'http://gitea.local/u/X.git' }], own), 'own');
  assert.strictEqual(ownership([{ url: 'https://gitlab.com/u/X.git' }], own), 'foreign');
  assert.strictEqual(ownership([{ url: 'https://github.com/other/X.git' }, { url: 'http://172.20.1.1/u/X.git' }], own), 'own');
  assert.strictEqual(ownership([{ url: __dirname }], own), 'own');
  assert.strictEqual(ownership([{ url: 'Z:/no/such/place' }], own), 'foreign');
  assert.strictEqual(hostOf('ssh://user@host.example:22/x'), 'host.example');
  assert.strictEqual(hostOf('nonsense'), null);
});

test('law: any public host that is not GitHub of the owner is foreign', () => {
  fc.assert(fc.property(fc.domain().filter((d) => d.includes('.') && !/\.local$/i.test(d) && !/github\.com$/i.test(d)), (d) => {
    assert.strictEqual(ownership([{ url: `https://${d}/u/x.git` }], ['ALEXalesha']), 'foreign');
  }), { numRuns: 200 });
});

test('catalog and HEAD: broken or missing files give empty results, not errors', () => {
  const d = tmpDir();
  try {
    assert.strictEqual(loadCatalog(path.join(d, 'none.json')).size, 0);
    writeFiles(d, { 'bad.json': '{broken', 'obj.json': '{"a":1}', 'bom.json': '\ufeff[{"local":"P\\\\A","name":"A"},{"x":1},null]' });
    assert.strictEqual(loadCatalog(path.join(d, 'bad.json')).size, 0);
    assert.strictEqual(loadCatalog(path.join(d, 'obj.json')).size, 0);
    assert.strictEqual(loadCatalog(path.join(d, 'bom.json')).size, 1);
    assert.strictEqual(loadCatalog(null).size, 0);
    assert.strictEqual(hasCommits(path.join(d, 'nogit')), false);
    writeFiles(d, { 'g1/HEAD': '0123456789012345678901234567890123456789\n', 'g2/HEAD': 'ref: refs/heads/main\n', 'g2/packed-refs': 'abc refs/heads/main\n', 'g3/HEAD': 'ref: refs/heads/main\n' });
    assert.strictEqual(hasCommits(path.join(d, 'g1')), true);
    assert.strictEqual(hasCommits(path.join(d, 'g2')), true);
    assert.strictEqual(hasCommits(path.join(d, 'g3')), false);
  } finally { rm(d); }
});

test('project list: unreadable root gives an empty list', () => {
  assert.deepStrictEqual(listProjects({ projectsRoot: path.join(tmpDir(), 'none'), owners: [] }), []);
});

test('settings: defaults are relative to the program, data folder from the environment', () => {
  const d = settings.defaults(path.join('X:', 'P', 'Apps', 'ProjectScore'));
  assert.strictEqual(d.projectsRoot, path.resolve('X:', 'P'));
  assert.strictEqual(d.installAllFile, path.join(path.resolve('X:', 'P'), 'Apps', 'InstallAll', 'install-all.ps1'));
  assert.strictEqual(d.host, '127.0.0.1');
  assert.strictEqual(settings.dataDir({ PROJECTSCORE_DATA: 'Q:/data' }), 'Q:/data');
  assert.strictEqual(settings.dataDir({ LOCALAPPDATA: 'L:/x' }), path.join('L:/x', 'ProjectScore'));
  assert.ok(settings.dataDir({}).endsWith('ProjectScore'));
});

test('settings: good fields taken, bad fields fall back one by one', () => {
  const dir = tmpDir();
  try {
    assert.strictEqual(settings.load({ dir }).problem, null);
    fs.writeFileSync(path.join(dir, 'settings.json'), '\ufeff' + JSON.stringify({ port: 5000, host: '0.0.0.0', owners: ['a'], skip: [1] }));
    const r = settings.load({ dir });
    assert.strictEqual(r.settings.port, 5000);
    assert.strictEqual(r.settings.host, '127.0.0.1', 'never listen outside without the explicit step');
    assert.deepStrictEqual(r.settings.owners, ['a']);
    assert.deepStrictEqual(r.settings.skip, ['Python/programms']);
    assert.strictEqual(r.problem, 'bad-field');
    fs.writeFileSync(path.join(dir, 'settings.json'), '[1,2]');
    assert.strictEqual(settings.load({ dir }).problem, 'not-object');
  } finally { rm(dir); }
});

test('law: broken settings file never crashes and always gives valid settings', () => {
  const dir = tmpDir();
  try {
    fc.assert(fc.property(fc.oneof(fc.string(), fc.json(), fc.uint8Array({ maxLength: 200 }).map((a) => Buffer.from(a))), (content) => {
      fs.writeFileSync(path.join(dir, 'settings.json'), content);
      const { settings: s } = settings.load({ dir });
      assert.ok(Number.isInteger(s.port) && s.port >= 0 && s.port <= 65535);
      assert.ok(s.host === '127.0.0.1' || s.host === 'localhost');
      assert.ok(typeof s.projectsRoot === 'string' && s.projectsRoot.length > 0);
      assert.ok(Array.isArray(s.owners) && Array.isArray(s.skip));
    }), { numRuns: 300 });
  } finally { rm(dir); }
});
