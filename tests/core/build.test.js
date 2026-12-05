'use strict';
// Законы раздела «Сборка и выпуск». Сеть и gh подменяются: тесты не ходят в интернет.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const build = require('../../src/core/analyzers/build');
const { cmpVersion } = require('../../src/core/versions');
const { makeContext } = require('../../src/core/context');
const { runSync } = require('../../src/core/run');
const { QUIET, fixtureRepo, tmpDir, rm, writeFiles, git, treeHash } = require('./helpers');

const RUNS = { numRuns: 150, seed: 20261025 };
const arbVer = fc.tuple(fc.nat({ max: 3 }), fc.nat({ max: 3 }), fc.nat({ max: 3 })).map((a) => a.join('.'));
const status = (r, id) => r.checks.find((c) => c.id === id).status;

function fakeRun(table) {
  return (cmd, args, o) => {
    const line = [cmd, ...(args || [])].join(' ');
    for (const [re, out] of table) if (re.test(line)) return out;
    if (cmd === 'git' && !/ls-remote/.test(line)) return runSync(cmd, args, o);
    return { code: null, error: 'ENOENT', stdout: '' };
  };
}

test('law: version check - installer finding exactly when the numbers differ', () => {
  fc.assert(fc.property(arbVer, arbVer, (app, inst) => {
    const r = build.checkVersions([
      { kind: 'app', file: 'src/A.csproj', line: 4, version: app, dir: 'src' },
      { kind: 'installer', file: 'installer/A.iss', line: 2, version: inst, dir: 'installer' },
    ]);
    assert.strictEqual(r.findings.length, app === inst ? 0 : 1);
    if (app !== inst) {
      assert.strictEqual(r.findings[0].level, 'A');
      assert.strictEqual(r.findings[0].file, 'installer/A.iss');
      assert.strictEqual(r.findings[0].line, 2);
    }
  }), RUNS);
});

test('law: version order - reflexive, antisymmetric, transitive; pre-release below release', () => {
  fc.assert(fc.property(arbVer, arbVer, arbVer, (a, b, c) => {
    assert.strictEqual(cmpVersion(a, a), 0);
    assert.strictEqual(cmpVersion(a, b) + cmpVersion(b, a), 0);
    if (cmpVersion(a, b) <= 0 && cmpVersion(b, c) <= 0) assert.ok(cmpVersion(a, c) <= 0);
  }), RUNS);
  assert.strictEqual(cmpVersion('1.2.10', '1.2.9'), 1);
  assert.strictEqual(cmpVersion('1.2', '1.2.0'), 0);
  assert.strictEqual(cmpVersion('2.0.0-beta', '2.0.0'), -1);
});

test('law: tag check - finding exactly when the newest code version is below the last tag', () => {
  const dir = fixtureRepo('good');
  try {
    const ctx = makeContext(dir);
    fc.assert(fc.property(fc.array(arbVer, { minLength: 1, maxLength: 3 }), fc.array(arbVer, { minLength: 1, maxLength: 3 }), (apps, tags) => {
      const sources = apps.map((v, i) => ({ kind: 'app', file: `p${i}/package.json`, line: 1, version: v, dir: `p${i}` }));
      const r = build.checkTag(ctx, tags.map((t) => `v${t}`), sources);
      const newest = apps.slice().sort(cmpVersion).pop();
      const last = tags.slice().sort(cmpVersion).pop();
      assert.strictEqual(r.findings.length, cmpVersion(newest, last) < 0 ? 1 : 0);
      assert.strictEqual(r.status.status, cmpVersion(newest, last) < 0 ? 'fail' : 'ok');
    }), RUNS);
    assert.strictEqual(build.checkTag(ctx, [], []).status.status, 'na');
    assert.strictEqual(build.checkTag(ctx, ['v1.0.0'], []).status.status, 'na');
    assert.strictEqual(build.checkTag({ git: false }, ['v1.0.0'], []).status.status, 'na');
    assert.deepStrictEqual(build.checkTag(ctx, ['v1.0.0'], [{ kind: 'app', version: '1.1.0', dir: '' }]).status.note.ru, 'версия 1.1.0 ещё не выпущена');
  } finally { rm(path.dirname(dir)); }
});

test('semver tags: v-prefixed and plain, others dropped', () => {
  assert.deepStrictEqual(build.semverTags(['v1.2.3', '2.0', 'release', 'v1.2.3-beta']), ['1.2.3', '2.0']);
});

test('InstallAll: released program with an installer must be listed', () => {
  const dir = fixtureRepo('installable', ['v1.0.0']);
  const lists = tmpDir();
  try {
    const yes = path.join(lists, 'yes.ps1');
    const no = path.join(lists, 'no.ps1');
    fs.writeFileSync(yes, "$Apps = @(\n  @{ Name = 'Fake'; Repo = 'FakeApp'; Asset = 'x' }\n)\n");
    fs.writeFileSync(no, "$Apps = @(\n  @{ Name = 'Other'; Repo = 'OtherApp'; Asset = 'x' }\n)\n");
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, installAllFile: yes }), 'installall'), 'ok');
    const bad = build.analyze(dir, { ...QUIET, installAllFile: no });
    assert.strictEqual(status(bad, 'installall'), 'fail');
    const f = bad.findings.find((x) => x.rule === 'rules.installall');
    assert.strictEqual(f.params.repo, 'FakeApp');
    const none = build.analyze(dir, { ...QUIET, installAllFile: path.join(lists, 'missing.ps1') });
    assert.strictEqual(status(none, 'installall'), 'skip');
  } finally { rm(path.dirname(dir)); rm(lists); }
});

test('InstallAll: repo name from a github remote when there is no publish.conf; no name - not checked', () => {
  const dir = fixtureRepo('installable', ['v1.0.0']);
  const lists = tmpDir();
  try {
    fs.rmSync(path.join(dir, 'tools'), { recursive: true });
    git(dir, 'commit', '-qam', 'no conf');
    const list = path.join(lists, 'l.ps1');
    fs.writeFileSync(list, "@{ Repo = 'FromRemote' }\n");
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, installAllFile: list }), 'installall'), 'skip');
    git(dir, 'remote', 'add', 'github', 'https://github.com/someone/FromRemote.git');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, installAllFile: list }), 'installall'), 'ok');
  } finally { rm(path.dirname(dir)); rm(lists); }
});

test('installable: electron-builder targets count as an installer', () => {
  const dir = tmpDir();
  try {
    writeFiles(dir, { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0', build: { win: { target: ['nsis'] } } }) });
    assert.strictEqual(build.isInstallable(makeContext(dir, { files: ['package.json'] })), true);
    writeFiles(dir, { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0' }) });
    assert.strictEqual(build.isInstallable(makeContext(dir, { files: ['package.json'] })), false);
  } finally { rm(dir); }
});

test('GitHub release: behind, missing, up to date; no gh or network - not checked', () => {
  const dir = fixtureRepo('installable', ['v1.0.0', 'v1.1.0']);
  try {
    const rel = (out) => build.analyze(dir, { ...QUIET, network: true, run: fakeRun([[/^gh release list -R MechtaFork\/FakeApp/, out]]) });
    let r = rel({ code: 0, stdout: '[{"tagName":"v1.0.0"},{"tagName":"nightly"}]' });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule.startsWith('build.release')).map((f) => [f.rule, f.params.github, f.params.tag]), [['build.release.behind', 'v1.0.0', 'v1.1.0']]);
    r = rel({ code: 0, stdout: '[]' });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule.startsWith('build.release')).map((f) => f.rule), ['build.release.missing']);
    assert.strictEqual(status(rel({ code: 0, stdout: '[{"tagName":"v1.1.0"}]' }), 'release'), 'ok');
    assert.strictEqual(status(rel({ code: 1, stdout: '' }), 'release'), 'skip');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, network: true, run: fakeRun([]) }), 'release'), 'skip');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET }), 'release'), 'skip', 'network off');
  } finally { rm(path.dirname(dir)); }
});

test('CI: green, red, pending, not run; without workflows a published project gets a V', () => {
  const dir = fixtureRepo('installable', ['v1.0.0']);
  const tok = tmpDir();
  try {
    let r = build.analyze(dir, { ...QUIET });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule === 'build.ci.missing').map((f) => f.level), ['V']);
    writeFiles(dir, { '.gitea/workflows/ci.yml': 'name: CI\n' });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'ci');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, network: true }), 'ci'), 'skip', 'no Gitea remote');
    git(dir, 'remote', 'add', 'origin', 'http://10.0.0.5:3000/me/FakeApp.git');
    const tokenFile = path.join(tok, 'token');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, network: true, giteaTokenFile: tokenFile }), 'ci'), 'skip', 'no token file');
    fs.writeFileSync(tokenFile, 'not-a-real-token');
    const seen = [];
    const ci = (answer) => build.analyze(dir, { ...QUIET, network: true, giteaTokenFile: tokenFile, run: fakeRun([]), fetchJson: (url, t) => { seen.push([url, t]); return answer; } });
    assert.strictEqual(status(ci({ status: 200, body: { state: 'success', total_count: 2 } }), 'ci'), 'ok');
    const red = ci({ status: 200, body: { state: 'failure', total_count: 1 } });
    assert.deepStrictEqual(red.findings.filter((f) => f.rule === 'build.ci.red').map((f) => [f.level, f.params.state]), [['B', 'failure']]);
    assert.strictEqual(status(ci({ status: 200, body: { state: 'pending', total_count: 1 } }), 'ci'), 'skip');
    assert.strictEqual(status(ci({ status: 200, body: { state: '', total_count: 0, statuses: [] } }), 'ci'), 'skip');
    assert.strictEqual(status(ci({ status: 404, body: null }), 'ci'), 'skip');
    assert.strictEqual(status(ci({ error: 'TimeoutError' }), 'ci'), 'skip');
    const sha = git(dir, 'rev-parse', 'HEAD').trim();
    assert.strictEqual(seen[0][0], `http://10.0.0.5:3000/api/v1/repos/me/FakeApp/commits/${sha}/status`);
    assert.strictEqual(seen[0][1], tokenFile, 'the token file path is passed, not the token');
  } finally { rm(path.dirname(dir)); rm(tok); }
});

test('sync: same commit on Gitea - ok, different - V; no Gitea - not needed', () => {
  const dir = fixtureRepo('good');
  try {
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, network: true }), 'sync'), 'na');
    git(dir, 'remote', 'add', 'origin', 'http://user@10.0.0.5:3000/me/Good.git');
    const sha = git(dir, 'rev-parse', 'HEAD').trim();
    const ls = (out) => build.analyze(dir, { ...QUIET, network: true, run: fakeRun([[/ls-remote origin refs\/heads\/main/, out]]) });
    assert.strictEqual(status(ls({ code: 0, stdout: `${sha}\trefs/heads/main\n` }), 'sync'), 'ok');
    const behind = ls({ code: 0, stdout: `${'0'.repeat(40)}\trefs/heads/main\n` });
    assert.deepStrictEqual(behind.findings.filter((f) => f.rule === 'build.push.behind').map((f) => f.params.branch), ['main']);
    assert.strictEqual(status(ls({ code: 2, stdout: '' }), 'sync'), 'skip');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET }), 'sync'), 'skip', 'network off');
    git(dir, 'checkout', '-q', '--detach');
    assert.strictEqual(status(build.analyze(dir, { ...QUIET, network: true }), 'sync'), 'skip', 'detached HEAD');
  } finally { rm(path.dirname(dir)); }
});

test('law: read only - build checks change nothing in the repo', () => {
  const dir = fixtureRepo('installable', ['v1.0.0']);
  try {
    const before = treeHash(dir);
    build.analyze(dir, { ...QUIET });
    assert.strictEqual(treeHash(dir), before);
  } finally { rm(path.dirname(dir)); }
});

test('not a git repo: tag, CI, sync are not needed or not checked', () => {
  const dir = tmpDir();
  try {
    writeFiles(dir, { 'package.json': '{"name":"a","version":"1.0.0"}', '.gitea/workflows/ci.yml': 'x' });
    const r = build.analyze(dir, { ...QUIET });
    assert.strictEqual(status(r, 'tag'), 'na');
    assert.strictEqual(status(r, 'ci'), 'skip');
    assert.strictEqual(status(r, 'sync'), 'na');
    assert.strictEqual(r.score, null, 'nothing checked - not a score');
  } finally { rm(dir); }
});
