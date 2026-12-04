'use strict';
// Законы раздела «Безопасность и личное». Все «секреты» и личное в тестах - выдуманные
// и собраны из кусков прямо здесь, чтобы ни один настоящий на вид токен не лёг в репо
// (и чтобы ProjectScore не ловил сам себя).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const sec = require('../../src/core/analyzers/security');
const priv = require('../../src/core/private');
const { QUIET, tmpDir, rm, writeFiles, git, treeHash } = require('./helpers');

const RUNS = { numRuns: 120, seed: 20261025 };
const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
const arbAlnum = (n) => fc.array(fc.constantFrom(...ALNUM), { minLength: n, maxLength: n }).map((a) => a.join(''));

// Выдуманные секреты по шаблонам сервисов.
const FAKE = {
  GitHub: (s) => `${'gh'}${'p_'}${s.slice(0, 36)}`,
  AWS: (s) => `${'AK'}${'IA'}${s.toUpperCase().replace(/[^A-Z0-9]/g, 'Q').slice(0, 16)}`,
  Anthropic: (s) => `${'sk-'}${'ant-'}${s.slice(0, 30)}`,
  Telegram: (s) => `123456789:${'AA'}${s.slice(0, 33)}`,
  Google: (s) => `${'AI'}${'za'}${s.slice(0, 35)}`,
};
const LAN = `${'192.'}${'168.'}5.7`;
const DRIVE = ['D:', 'Drive', 'Person', 'x.txt'].join('\\');
const NAME = ['Tes', 'tovich'].join('');
const EMAIL = ['person', 'mail.test'].join('@');

function repo(files, cfg = {}) {
  const dir = tmpDir('ps-sec-');
  writeFiles(dir, files);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'user.email', cfg.email || 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  if (cfg.name) git(dir, 'config', 'publish.privateName', cfg.name);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first version');
  return dir;
}

const opts = (extra = {}) => ({ ...QUIET, ...extra });

test('law: every fake key of every service is recognised, its kind named', () => {
  fc.assert(fc.property(fc.constantFrom(...Object.keys(FAKE)), arbAlnum(40), fc.string({ maxLength: 20 }), (kind, s, pre) => {
    const line = `${pre.replace(/[A-Za-z0-9_]/g, ' ')} key ${FAKE[kind](s)} end`;
    assert.strictEqual(sec.secretKind(line), kind);
  }), RUNS);
});

test('П-436: AKIA inside a long base64 run (model data) is not an AWS key; a standalone key still is', () => {
  const key = 'AKIA' + 'Q7XJ2LMNOP3RSTUV';
  fc.assert(fc.property(fc.stringMatching(/^[A-Za-z0-9+/]{8,40}$/), fc.stringMatching(/^[A-Za-z0-9+/]{8,40}$/), (a, b) => {
    assert.strictEqual(sec.secretKind(`const MESH = "${a}${key}${b}==";`), null, 'base64 сетки - не ключ');
  }), { numRuns: 200, seed: 436 });
  for (const line of [`aws_key = "${key}"`, `AWS_ACCESS_KEY_ID=${key}`, `key: ${key}`, `'${key}'`, key])
    assert.strictEqual(sec.secretKind(line), 'AWS', line);
});

test('law: ordinary text and code never look like a secret', () => {
  fc.assert(fc.property(fc.array(fc.constantFrom('const', 'x', '=', 'value', '42', 'return', 'path', 'token', 'secret', 'if', '(', ')', ';', '"text"', 'skip'), { maxLength: 30 }), (words) => {
    const line = words.join(' ');
    assert.strictEqual(sec.secretKind(line), null);
    assert.strictEqual(sec.assignedSecret(line), false);
  }), RUNS);
});

test('law: entropy is between 0 and log2(length)', () => {
  fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 60 }), (s) => {
    const e = sec.entropy(s);
    assert.ok(e >= 0 && e <= Math.log2([...s].length) + 1e-9);
  }), RUNS);
});

test('assigned secret: long random value in key/token/password; placeholders and plain words are not', () => {
  const v = ['Zx9', 'Qw2', 'Lp7', 'Rt5', 'Mn3', 'Kd8'].join('');
  assert.strictEqual(sec.assignedSecret(`api_key = "${v}"`), true);
  assert.strictEqual(sec.assignedSecret(`password: '${v}'`), true);
  assert.strictEqual(sec.assignedSecret('api_key = "your_api_key_here_1234"'), false);
  assert.strictEqual(sec.assignedSecret('token = "aaaaaaaaaaaaaaaaaaaaaaaa1"'), false);
  assert.strictEqual(sec.assignedSecret('token = "abcdefghijklmnopqrstuv"'), false, 'no digits');
  assert.strictEqual(sec.assignedSecret(`name = "${v}"`), false, 'not a secret name');
  assert.strictEqual(sec.assignedSecret('TOKEN_CHARS = "0123456789abcdefghijklmnopqrstuvwxyz_"'), false, 'an alphabet is not a secret');
});

test('secret in a file: A with file and line; marked line and fixtures are skipped', () => {
  const key = FAKE.GitHub('a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9');
  const dir = repo({
    'src/app.js': `const a = 1;\nconst t = '${key}';\n`,
    'src/ok.js': `const t = '${key}'; // projectscore: ignore\n`,
    'tests/fixtures/x/leak.js': `'${key}'\n`,
  });
  try {
    const r = sec.analyze(dir, opts());
    const f = r.findings.filter((x) => x.rule === 'security.secret');
    assert.deepStrictEqual(f.map((x) => [x.level, x.file, x.line, x.params.kind]), [['A', 'src/app.js', 2, 'GitHub']]);
    assert.strictEqual(r.checks.find((c) => c.id === 'secrets').status, 'fail');
    assert.strictEqual(r.findings.filter((x) => x.rule === 'security.secretHistory').length, 0, 'still in the file - not reported twice');
  } finally { rm(dir); }
});

test('secret removed from the file stays in history - found with the commit', () => {
  const key = FAKE.Telegram('Bq3Wr5Ty7Ui9Op1As3Df5Gh7Jk9Lz1Xc3Vb5Nm7');
  const dir = repo({ 'bot.py': `TOKEN = '${key}'\n` });
  try {
    writeFiles(dir, { 'bot.py': "TOKEN = open('token.txt').read()\n" });
    git(dir, 'commit', '-qam', 'token from a file');
    const sha = git(dir, 'rev-parse', '--short', 'HEAD~1').trim();
    const r = sec.analyze(dir, opts());
    assert.strictEqual(r.findings.filter((x) => x.rule === 'security.secret').length, 0);
    const h = r.findings.filter((x) => x.rule === 'security.secretHistory');
    assert.strictEqual(h.length, 1);
    assert.strictEqual(h[0].file, 'bot.py');
    assert.strictEqual(h[0].params.commit, sha);
    assert.strictEqual(h[0].level, 'B', 'not published - B');
    writeFiles(dir, { 'tools/publish.conf': 'REPO=ALEXalesha/Bot\n' });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'publish settings');
    assert.strictEqual(sec.analyze(dir, opts()).findings.find((x) => x.rule === 'security.secretHistory').level, 'A', 'published - A');
  } finally { rm(dir); }
});

test('history scan: timeout and git error are "not checked", not a pass', () => {
  assert.deepStrictEqual(sec.scanHistory('.', new Set(), false, () => ({ timedOut: true })).status, 'skip');
  assert.deepStrictEqual(sec.scanHistory('.', new Set(), false, () => ({ code: 128, stdout: '' })).status, 'skip');
});

test('personal data from git config and Steam folders; V when not published, B when published', () => {
  const steam = tmpDir('ps-steam-');
  fs.mkdirSync(path.join(steam, '123456789'));
  fs.mkdirSync(path.join(steam, 'config'));
  const id64 = String(76561197960265728n + 123456789n);
  const dir = repo({
    'README.md': `# App\n\nBy ${NAME}.\n`,
    'notes.txt': `server ${LAN}\nfile ${DRIVE}\nmail ${EMAIL}\nsteam ${id64}\n`,
    'ok.txt': `server ${LAN} <!-- projectscore: ignore -->\n`,
  }, { name: NAME, email: EMAIL });
  try {
    let r = sec.analyze(dir, opts({ steamDir: steam }));
    const kinds = (rr) => rr.findings.filter((x) => x.rule === 'security.personal').map((x) => `${x.file}|${x.params.kind.en}|${x.level}`).sort();
    assert.deepStrictEqual(kinds(r), [
      'README.md|surname|V',
      'notes.txt|Steam id|V',
      'notes.txt|email|V',
      'notes.txt|home network address 192.168.*|V',
      'notes.txt|path to the personal folder on disk|V',
    ]);
    git(dir, 'remote', 'add', 'github', 'https://github.com/ALEXalesha/App.git');
    r = sec.analyze(dir, opts({ steamDir: steam }));
    assert.ok(kinds(r).every((k) => k.endsWith('|B')));
    assert.strictEqual(r.checks.find((c) => c.id === 'github').status, 'skip', 'no github-main branch - not checked');
  } finally { rm(dir); rm(steam); }
});

test('github-main: personal data in files and in commit authors is A', () => {
  const dir = repo({ 'a.txt': 'clean\n', 'tools/publish.conf': 'REPO=ALEXalesha/App\n' }, { name: NAME, email: EMAIL });
  try {
    git(dir, 'checkout', '-q', '-b', 'github-main');
    writeFiles(dir, { 'docs/how.md': `Open http://${LAN}:3000\n` });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'docs');
    git(dir, 'checkout', '-q', 'main');
    const r = sec.analyze(dir, opts());
    const g = r.findings.filter((x) => x.rule === 'security.githubPersonal');
    assert.deepStrictEqual(g.map((x) => [x.level, x.file, x.line]), [['A', 'docs/how.md', 1]]);
    assert.ok(r.findings.some((x) => x.rule === 'security.githubAuthor' && x.params.kind.en === 'email'));
    assert.strictEqual(r.checks.find((c) => c.id === 'github').status, 'fail');
    assert.strictEqual(r.findings.filter((x) => x.rule === 'security.personal').length, 0, 'main is clean');
  } finally { rm(dir); }
});

test('law: read only - the whole repo, .git included, is unchanged after the scan', () => {
  const dir = repo({ 'a.js': `const k = '${FAKE.AWS('abcdefghijklmnop')}';\n`, 'package-lock.json': '{"version":"1.0.0"}' });
  try {
    const before = treeHash(dir);
    sec.analyze(dir, opts());
    assert.strictEqual(treeHash(dir), before);
  } finally { rm(dir); }
});

test('markers: privateName list, example emails dropped, Steam ids long and short', () => {
  const dir = repo({ 'a.txt': 'x\n' }, { name: `${NAME}, Ab`, email: 'someone@example.com' });
  const steam = tmpDir();
  try {
    fs.mkdirSync(path.join(steam, '42424242'));
    fs.mkdirSync(path.join(steam, '0'));
    const m = priv.markers(dir, { steamDir: steam });
    assert.deepStrictEqual(m.names, [NAME]);
    assert.deepStrictEqual(m.emails, []);
    assert.deepStrictEqual(m.steam, ['42424242', String(76561197960265728n + 42424242n)]);
    assert.deepStrictEqual(priv.steamIds(path.join(steam, 'none')), []);
    assert.strictEqual(priv.steamIds(null).length, 0);
    git(dir, 'config', 'publish.privatePath', ['D:', 'Drive', 'Person'].join('/'));
    const p = priv.patterns(priv.markers(dir, { steamDir: null })).find((x) => x.kind === 'path');
    assert.ok(p.re.test(DRIVE), 'backslashes match a slash path');
  } finally { rm(dir); rm(steam); }
});

test('law: a LAN address is found only as a whole address', () => {
  const pats = priv.patterns({ names: [], paths: [], emails: [], steam: [] });
  const lan = pats.find((p) => p.kind === 'lan').re;
  fc.assert(fc.property(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), (a, b) => {
    assert.ok(lan.test(`http://${'192.'}${'168.'}${a}.${b}:3000`));
    assert.ok(!lan.test(`version 1${'192.'}${'168.'}${a}.${b}`));
  }), RUNS);
});

function fakeRun(table) {
  const calls = [];
  const run = (cmd, args, o) => {
    calls.push([cmd, ...(args || [])].join(' '));
    for (const [re, out] of table) if (re.test([cmd, ...(args || [])].join(' '))) return typeof out === 'function' ? out(o) : out;
    if (cmd === 'git') return require('../../src/core/run').runSync(cmd, args, o);
    return { code: null, error: 'ENOENT', stdout: '' };
  };
  run.calls = calls;
  return run;
}

test('npm audit: severities become A/B/V, a network error is "not checked"', () => {
  const dir = repo({ 'package.json': '{"name":"a","version":"1.0.0"}', 'package-lock.json': '{"name":"a","version":"1.0.0"}' });
  try {
    const answer = (v) => fakeRun([[/^npm audit/, { code: 1, stdout: JSON.stringify({ metadata: { vulnerabilities: v } }) }]]);
    const level = (v) => sec.analyze(dir, { ...QUIET, audit: true, run: answer(v) }).findings.filter((f) => f.rule === 'security.audit').map((f) => f.level);
    assert.deepStrictEqual(level({ critical: 0, high: 2, moderate: 1, low: 0 }), ['A']);
    assert.deepStrictEqual(level({ critical: 0, high: 0, moderate: 1, low: 3 }), ['B']);
    assert.deepStrictEqual(level({ critical: 0, high: 0, moderate: 0, low: 3 }), ['V']);
    assert.deepStrictEqual(level({ critical: 0, high: 0, moderate: 0, low: 0 }), []);
    const off = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([[/^npm audit/, { code: 1, stdout: '{"error":{"code":"ENOTFOUND"}}' }]]) });
    assert.strictEqual(off.checks.find((c) => c.id === 'npmAudit').status, 'skip');
    const quick = sec.analyze(dir, { ...QUIET, audit: false });
    assert.strictEqual(quick.checks.find((c) => c.id === 'npmAudit').status, 'skip');
    assert.strictEqual(quick.checks.find((c) => c.id === 'pipAudit').status, 'na');
  } finally { rm(dir); }
});

test('pip-audit: missing tool - not checked; vulnerabilities - B', () => {
  const dir = repo({ 'requirements.txt': 'requests==2.0\n' });
  try {
    let r = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([]) });
    assert.strictEqual(r.checks.find((c) => c.id === 'pipAudit').status, 'skip');
    const run = fakeRun([[/pip-audit --version/, { code: 0, stdout: '2.7' }], [/pip-audit -r/, { code: 1, stdout: JSON.stringify({ dependencies: [{ name: 'requests', vulns: [{ id: 'X' }, { id: 'Y' }] }] }) }]]);
    r = sec.analyze(dir, { ...QUIET, audit: true, run });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule === 'security.audit').map((f) => [f.level, f.params.summary]), [['B', '2']]);
    const clean = fakeRun([[/pip-audit --version/, { code: 0, stdout: '2.7' }], [/pip-audit -r/, { code: 0, stdout: '{"dependencies":[{"name":"a","vulns":[]}]}' }]]);
    assert.strictEqual(sec.analyze(dir, { ...QUIET, audit: true, run: clean }).checks.find((c) => c.id === 'pipAudit').status, 'ok');
    const broken = fakeRun([[/pip-audit --version/, { code: 0, stdout: '2.7' }], [/pip-audit -r/, { code: 1, stdout: 'oops' }]]);
    assert.strictEqual(sec.analyze(dir, { ...QUIET, audit: true, run: broken }).checks.find((c) => c.id === 'pipAudit').status, 'skip');
  } finally { rm(dir); }
});

test('dotnet: not restored - not checked; vulnerable packages by severity', () => {
  const dir = repo({ 'App/App.csproj': '<Project/>' });
  try {
    let r = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([]) });
    assert.strictEqual(r.checks.find((c) => c.id === 'dotnetAudit').status, 'skip');
    writeFiles(dir, { 'App/obj/project.assets.json': '{}' });
    const vul = (sev) => ({ code: 0, stdout: JSON.stringify({ projects: [{ frameworks: [{ topLevelPackages: [{ vulnerabilities: [{ severity: sev }] }] }] }] }) });
    r = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([[/^dotnet list/, vul('High')]]) });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule === 'security.audit').map((f) => f.level), ['A']);
    r = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([[/^dotnet list/, vul('Moderate')]]) });
    assert.deepStrictEqual(r.findings.filter((f) => f.rule === 'security.audit').map((f) => f.level), ['B']);
    r = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([[/^dotnet list/, { code: 0, stdout: '{"projects":[{"frameworks":[]}]}' }]]) });
    assert.strictEqual(r.checks.find((c) => c.id === 'dotnetAudit').status, 'ok');
    r = sec.analyze(dir, { ...QUIET, audit: true, run: fakeRun([[/^dotnet list/, { code: 1, stdout: 'error' }]]) });
    assert.strictEqual(r.checks.find((c) => c.id === 'dotnetAudit').status, 'skip');
  } finally { rm(dir); }
});

test('not a git repo: files are scanned, history is "not checked"', () => {
  const dir = tmpDir();
  try {
    writeFiles(dir, { 'a.js': `x = '${FAKE.Google('A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9')}'\n` });
    const r = sec.analyze(dir, opts());
    assert.strictEqual(r.checks.find((c) => c.id === 'history').status, 'skip');
    assert.strictEqual(r.findings[0].rule, 'security.secret');
  } finally { rm(dir); }
});

test('ProjectScore itself: no secrets and no personal data in its own files', () => {
  const root = path.join(__dirname, '..', '..');
  const r = sec.analyze(root, { ...QUIET, steamDir: undefined });
  const bad = r.findings.filter((f) => ['security.secret', 'security.assigned', 'security.personal'].includes(f.rule));
  assert.deepStrictEqual(bad.map((f) => `${f.rule} ${f.file}:${f.line}`), []);
});
