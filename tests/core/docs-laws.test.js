'use strict';
// Законы раздела «Оформление» на случайных входах и на настоящих git-репо.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const docs = require('../../src/core/analyzers/docs');
const { tmpDir, fixtureRepo, writeFiles, treeHash, rm, git, FIXTURES } = require('./helpers');

const RUNS = { numRuns: 200 };
const DASH = '—';
const B = {
  status: '[![Status](https://img.shields.io/badge/status-stable-brightgreen)](#)',
  release: '[![Release](https://img.shields.io/github/v/release/x/y)](https://github.com/x/y/releases/latest)',
  license: '[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)',
  stack: '[![Electron](https://img.shields.io/badge/Electron-47848F?logo=electron)](https://www.electronjs.org/)',
  built: '[![Built with Claude Code](https://img.shields.io/badge/Built_with-Claude_Code-D97757?logo=claude)](https://claude.com/claude-code)',
};
const AUTHOR = { en: 'Code, tests and docs are written by Claude (Anthropic) in Claude Code. Ideas, testing and decisions - Alexey.', ru: 'Код, тесты и документация этого проекта написаны Claude (Anthropic) в Claude Code. Идеи, проверка и решения - Алексей.' };

// Обычная строка прозы без значков, тире и строки авторства.
const arbProse = fc.stringMatching(/^[A-Za-z0-9 ,.()-]{0,40}$/).filter((s) => !s.trimStart().startsWith('```') && !s.trimStart().startsWith('~~~'));
const arbRuProse = fc.stringMatching(/^[а-яА-Я ,.]{0,40}$/);

function header(lang, middle, opts = {}) {
  const lines = [`# Title`, '', ...opts.before, ''];
  lines.push(middle.join(' '));
  if (opts.blank !== false) lines.push('');
  lines.push(AUTHOR[lang], '', ...opts.after);
  return lines.join(opts.crlf ? '\r\n' : '\n');
}

test('law: a correct header has no header findings, whatever prose is around it', () => {
  fc.assert(fc.property(
    fc.constantFrom('en', 'ru'),
    fc.subarray([B.release, B.license, B.stack]),
    fc.array(arbProse, { maxLength: 6 }),
    fc.array(arbProse, { maxLength: 6 }),
    fc.boolean(),
    (lang, middle, before, after, crlf) => {
      const text = header(lang, [B.status, ...middle, B.built], { before: lang === 'ru' ? before.map(() => 'Русский текст.') : before, after, crlf });
      assert.deepStrictEqual(docs.checkHeader('README.md', text, lang), []);
    },
  ), RUNS);
});

test('law: Built with Claude Code anywhere but last - exactly one builtWithLast', () => {
  fc.assert(fc.property(fc.shuffledSubarray([B.release, B.license, B.stack], { minLength: 1 }), fc.nat(), (middle, k) => {
    const all = [B.status, ...middle];
    const pos = k % all.length;
    all.splice(pos, 0, B.built);
    const rules = docs.checkHeader('README.md', header('en', all, { before: [], after: [] }), 'en').map((f) => f.rule);
    assert.deepStrictEqual(rules, ['docs.badges.builtWithLast']);
  }), RUNS);
});

test('law: badges on N lines - one split finding with count N and the line of the second', () => {
  fc.assert(fc.property(fc.integer({ min: 2, max: 4 }), fc.array(arbProse, { maxLength: 3 }), (n, before) => {
    const badges = [B.status, B.release, B.license, B.built].slice(0, Math.max(n, 2));
    while (badges.length < n) badges.unshift(B.stack);
    const lines = ['# T', '', ...before.map((s) => s.replace(/\[|\]/g, '')), '', ...badges.slice(0, n - 1), badges.slice(n - 1).join(' '), '', AUTHOR.en, ''];
    const text = lines.join('\n');
    const f = docs.checkHeader('README.md', text, 'en').filter((x) => x.rule === 'docs.badges.split');
    assert.strictEqual(f.length, 1);
    assert.strictEqual(f[0].params.count, n);
    assert.strictEqual(f[0].line, 5 + before.length);
  }), RUNS);
});

test('law: long dashes - the finding has the exact count and the first line', () => {
  fc.assert(fc.property(fc.array(fc.tuple(arbProse, fc.nat({ max: 3 })), { minLength: 1, maxLength: 30 }), (rows) => {
    const dir = tmpDir();
    try {
      const lines = rows.map(([s, n]) => s + ` ${DASH}`.repeat(n));
      writeFiles(dir, { 'NOTES.md': lines.join('\n') });
      const total = rows.reduce((a, [, n]) => a + n, 0);
      const first = rows.findIndex(([, n]) => n > 0);
      const found = docs.checkDashes(dir, ['NOTES.md']);
      if (total === 0) { assert.strictEqual(found.length, 0); return; }
      assert.strictEqual(found.length, 1);
      assert.strictEqual(found[0].params.count, total);
      assert.strictEqual(found[0].line, first + 1);
    } finally { rm(dir); }
  }), { numRuns: 60 });
});

test('law: language of a README is decided by words, not by badge URLs', () => {
  fc.assert(fc.property(fc.array(arbRuProse.filter((s) => s.replace(/[ ,.]/g, '').length > 3), { minLength: 1, maxLength: 5 }), (ru) => {
    const text = [`# Проект`, '', ...ru, '', Object.values(B).join(' '), '', AUTHOR.ru].join('\n');
    assert.strictEqual(docs.langOf(text), 'ru');
  }), RUNS);
  assert.strictEqual(docs.langOf('# Title\n\nPlain English text.\n'), 'en');
  assert.strictEqual(docs.langOf(''), 'en');
  // Подписи значков тоже не слова README: длинные английские подписи не делают русский файл английским.
  const longAlt = Array.from({ length: 6 }, (_, i) => `[![Built with Claude Code and a long English badge caption number ${i}](https://img.shields.io/badge/x-y-blue)](https://example.com/${i})`).join(' ');
  assert.strictEqual(docs.langOf(['# Проект', '', 'Короткое описание.', '', longAlt, ''].join('\n')), 'ru');
});

test('CHANGELOG: a version counts only as a heading, not as a word in the text', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'CHANGELOG.md': '# Changes\n\n## 1.0.0\n\n- works since 2.0.0 too\n- see v2.0.0 notes\n' });
    const r = docs.checkChangelog(d, ['CHANGELOG.md'], ['1.0.0', '2.0.0']);
    assert.deepStrictEqual(r.findings.map((f) => f.params.version), ['2.0.0']);
    writeFiles(d, { 'CHANGELOG.md': '# Changes\n\n### v2.0.0 - 25.10\n\n## 1.0.0 / 0.9.0\n' });
    assert.deepStrictEqual(docs.checkChangelog(d, ['CHANGELOG.md'], ['1.0.0', '2.0.0', '0.9.0']).findings, []);
    assert.strictEqual(docs.checkChangelog(d, ['CHANGELOG.md'], ['2.0']).findings.length, 1, '2.0 is not 2.0.0');
  } finally { rm(d); }
});

test('law: donation service is found in any case and spelling, except with the ignore mark', () => {
  const name = ['Ko', '-fi'];
  fc.assert(fc.property(fc.constantFrom('', '-', '_', ' '), fc.boolean(), fc.boolean(), (sep, upper, mark) => {
    const word = (upper ? 'KO' : 'ko') + sep + (upper ? 'FI' : 'fi');
    const dir = tmpDir();
    try {
      writeFiles(dir, { 'a.md': `line one\nsupport me on ${word}${mark ? ' projectscore: ignore' : ''}\n` });
      const found = docs.checkDonations(dir, ['a.md']);
      if (mark) assert.strictEqual(found.length, 0);
      else { assert.strictEqual(found.length, 1); assert.strictEqual(found[0].line, 2); }
    } finally { rm(dir); }
  }), { numRuns: 40 });
  assert.ok(name.join('').length > 0);
});

test('law: version check - installer finding exactly when the numbers differ', () => {
  const arbVer = fc.tuple(fc.nat({ max: 3 }), fc.nat({ max: 3 }), fc.nat({ max: 3 })).map((a) => a.join('.'));
  fc.assert(fc.property(arbVer, arbVer, (app, inst) => {
    const r = docs.checkVersions([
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

test('law: read only - analysing a real git repo changes nothing, .git included', () => {
  const dir = fixtureRepo('installable', ['v1.0.0']);
  try {
    const before = treeHash(dir);
    docs.analyze(dir, {});
    docs.analyze(dir, { installAllFile: path.join(dir, 'missing.ps1') });
    assert.strictEqual(treeHash(dir), before);
  } finally { rm(path.dirname(dir)); }
});

test('git repo: only tracked files count, tags become versions for CHANGELOG', () => {
  const dir = fixtureRepo('good', ['v1.0.0', 'v1.2.0', 'not-a-version']);
  try {
    writeFiles(dir, { 'untracked.md': `junk ${DASH}\n` });
    const r = docs.analyze(dir, {});
    assert.deepStrictEqual(r.findings.map((f) => `${f.rule}|${f.params.version || ''}`), ['docs.changelog.version|1.0.0']);
  } finally { rm(path.dirname(dir)); }
});

test('InstallAll: released program with an installer must be listed', () => {
  const dir = fixtureRepo('installable', ['v1.0.0']);
  const lists = tmpDir();
  try {
    const yes = path.join(lists, 'yes.ps1');
    const no = path.join(lists, 'no.ps1');
    fs.writeFileSync(yes, "$Apps = @(\n  @{ Name = 'Fake'; Repo = 'FakeApp'; Asset = 'x' }\n)\n");
    fs.writeFileSync(no, "$Apps = @(\n  @{ Name = 'Other'; Repo = 'OtherApp'; Asset = 'x' }\n)\n");
    const ok = docs.analyze(dir, { installAllFile: yes });
    assert.strictEqual(ok.checks.find((c) => c.id === 'installall').status, 'ok');
    const bad = docs.analyze(dir, { installAllFile: no });
    assert.strictEqual(bad.checks.find((c) => c.id === 'installall').status, 'fail');
    assert.deepStrictEqual(bad.findings.map((f) => f.rule), ['rules.installall']);
    assert.strictEqual(bad.findings[0].params.repo, 'FakeApp');
    const none = docs.analyze(dir, { installAllFile: path.join(lists, 'missing.ps1') });
    assert.strictEqual(none.checks.find((c) => c.id === 'installall').status, 'skip');
    assert.strictEqual(none.score, 100, 'not checked is not a minus');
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
    assert.strictEqual(docs.analyze(dir, { installAllFile: list }).checks.find((c) => c.id === 'installall').status, 'skip');
    git(dir, 'remote', 'add', 'github', 'https://github.com/someone/FromRemote.git');
    assert.strictEqual(docs.analyze(dir, { installAllFile: list }).checks.find((c) => c.id === 'installall').status, 'ok');
  } finally { rm(path.dirname(dir)); rm(lists); }
});

test('installable: electron-builder targets count as an installer', () => {
  const dir = tmpDir();
  try {
    writeFiles(dir, { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0', build: { win: { target: ['nsis'] } } }) });
    assert.strictEqual(docs.isInstallable(dir, ['package.json']), true);
    writeFiles(dir, { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0' }) });
    assert.strictEqual(docs.isInstallable(dir, ['package.json']), false);
  } finally { rm(dir); }
});

test('README only in Russian or only in English without README.md - the other language is asked for', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'README.ru.md': '# Проект\n\nОписание по-русски.\n' });
    let r = docs.checkReadme(d, ['README.ru.md']);
    assert.deepStrictEqual(r.files.map((f) => [f.file, f.lang]), [['README.ru.md', 'ru']]);
    assert.deepStrictEqual(r.findings.map((f) => [f.rule, f.params.missing, f.params.file]), [['docs.readme.lang', 'EN', 'README.md']]);
    writeFiles(d, { 'README.en.md': '# Project\n\nEnglish text.\n' });
    r = docs.checkReadme(d, ['README.en.md']);
    assert.deepStrictEqual(r.findings.map((f) => f.params.missing), ['RU']);
    writeFiles(d, { 'README.md': '# Проект\n\nТолько русский текст.\n' });
    r = docs.checkReadme(d, ['README.md']);
    assert.deepStrictEqual(r.findings.map((f) => [f.params.missing, f.params.file]), [['EN', 'README.en.md']]);
  } finally { rm(d); }
});

test('analyze refuses a missing folder', () => {
  assert.throws(() => docs.analyze(path.join(FIXTURES, 'no-such-folder')));
});

test('semver tags: v-prefixed and plain, others dropped', () => {
  assert.deepStrictEqual(docs.semverTags(['v1.2.3', '2.0', 'release', 'v1.2.3-beta']), ['1.2.3', '2.0']);
});
