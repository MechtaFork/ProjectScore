'use strict';
// Где записана версия и чтение файлов проекта.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const v = require('../../src/core/versions');
const files = require('../../src/core/files');
const { tmpDir, writeFiles, rm } = require('./helpers');

test('installer: define inside #ifndef of the same name is a fallback, not a second place', () => {
  const guarded = '#ifndef AppVersion\n  #define AppVersion "0.0.0"\n#endif\n#define Other "1"\n';
  assert.deepStrictEqual(v.fromInstaller('a.iss', guarded), []);
  const other = '#ifndef SourceDir\n  #define MyAppVersion "1.2.3"\n#endif\n';
  assert.strictEqual(v.fromInstaller('a.iss', other)[0].version, '1.2.3');
  const nested = '#if 1\n#ifndef AppVersion\n#define AppVersion "0.1"\n#endif\n#endif\n#define AppVersion "2.0.0"\n';
  assert.deepStrictEqual(v.fromInstaller('a.iss', nested).map((s) => [s.version, s.line]), [['2.0.0', 6]]);
  const nsis = '!ifndef VERSION\n!define VERSION "0.0.1"\n!endif\n!define REGKEY "Software\\CurrentVersion\\x"\n';
  assert.deepStrictEqual(v.fromInstaller('a.nsi', nsis), []);
});

test('law: a version written in any one source is read back with its line', () => {
  const arbVer = fc.tuple(fc.nat({ max: 99 }), fc.nat({ max: 99 }), fc.nat({ max: 99 })).map((a) => a.join('.'));
  fc.assert(fc.property(arbVer, fc.nat({ max: 5 }), (ver, pad) => {
    const blank = '\n'.repeat(pad);
    assert.deepStrictEqual(v.fromCsproj('a.csproj', `<Project>${blank}\n  <Version>${ver}</Version>\n</Project>`).map((s) => [s.version, s.line]), [[ver, pad + 2]]);
    assert.deepStrictEqual(v.fromInstaller('a.iss', `; x${blank}\n#define MyAppVersion "${ver}"\n`).map((s) => [s.version, s.line]), [[ver, pad + 2]]);
    assert.deepStrictEqual(v.fromPyproject('pyproject.toml', `[tool.x]\nversion = "9.9.9"\n[project]${blank}\nversion = "${ver}"\n`).map((s) => [s.version, s.line]), [[ver, pad + 4]]);
    assert.deepStrictEqual(v.fromPython('pkg/version.py', `# v${blank}\nVERSION = "${ver}"\n`).map((s) => s.version), [ver]);
    assert.deepStrictEqual(v.fromPython('pkg/__init__.py', `VERSION = "${ver}"\n__version__ = '${ver}'\n`).map((s) => [s.version, s.line, s.init]), [[ver, 2, true]]);
    assert.deepStrictEqual(v.fromPackageJson('package.json', JSON.stringify({ name: 'x', version: ver }, null, 2)).map((s) => [s.version, s.line]), [[ver, 3]]);
  }), { numRuns: 200 });
});

test('broken JSON and missing versions give nothing', () => {
  assert.deepStrictEqual(v.fromPackageJson('package.json', '{oops'), []);
  assert.deepStrictEqual(v.fromPackageJson('package.json', '{"name":"x"}'), []);
  assert.deepStrictEqual(v.fromLock('package-lock.json', '{oops'), []);
  assert.deepStrictEqual(v.fromLock('package-lock.json', 'null'), []);
  assert.deepStrictEqual(v.fromCsproj('a.csproj', '<Project/>'), []);
  assert.deepStrictEqual(v.fromPyproject('pyproject.toml', '[project]\nname = "x"\n'), []);
  assert.deepStrictEqual(v.fromPython('a/__init__.py', 'VERSION = "1.0.0"\n'), []);
});

test('version sources skip tests, vendor and fixtures; compare pairs', () => {
  const d = tmpDir();
  try {
    writeFiles(d, {
      'package.json': '{"name":"a","version":"1.0.0"}',
      'package-lock.json': '{"name":"a","version":"1.0.0"}',
      'node_modules/x/package.json': '{"version":"5.0.0"}',
      'vendor/y/package.json': '{"version":"6.0.0"}',
      'tests/fixtures/z/package.json': '{"version":"7.0.0"}',
      'tests/T/T.csproj': '<Version>8.0.0</Version>',
      'big.bin': Buffer.from([0, 1, 2]),
      'web/package.json': '{"name":"w","version":"2.0.0"}',
    });
    const list = Object.keys({ 'package.json': 1, 'package-lock.json': 1, 'node_modules/x/package.json': 1, 'vendor/y/package.json': 1, 'tests/fixtures/z/package.json': 1, 'tests/T/T.csproj': 1, 'web/package.json': 1, 'missing/package.json': 1 });
    const src = v.versionSources(d, list);
    assert.deepStrictEqual(src.map((s) => `${s.kind}:${s.file}:${s.version}`).sort(), ['app:package.json:1.0.0', 'app:web/package.json:2.0.0', 'lock:package-lock.json:1.0.0']);
    const cmp = v.compare(src);
    assert.strictEqual(cmp.pairs, 1);
    assert.deepStrictEqual(cmp.problems, []);
    // установщик без версии программы рядом - сравнивать не с чем
    assert.strictEqual(v.compare([{ kind: 'installer', file: 'a.iss', line: 1, version: '1', dir: '' }]).pairs, 0);
    // pyproject без модулей - пары нет
    assert.strictEqual(v.compare([{ kind: 'app', pyproject: true, file: 'pyproject.toml', line: 1, version: '1', dir: '' }]).pairs, 0);
    // lock без package.json рядом - пары нет
    assert.strictEqual(v.compare([{ kind: 'lock', file: 'x/package-lock.json', line: 1, version: '1', dir: 'x' }]).pairs, 0);
  } finally { rm(d); }
});

test('files: walk without git skips build folders; text reader drops BOM, refuses binary and huge files', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'a.md': '﻿hello\r\nworld', 'node_modules/x.js': 'x', 'dist/out.js': 'x', 'src/b.js': 'b', 'bin.dat': Buffer.from([1, 0, 2]) });
    assert.deepStrictEqual(files.listFiles(d), ['a.md', 'bin.dat', 'src/b.js']);
    assert.strictEqual(files.readText(path.join(d, 'a.md')), 'hello\r\nworld');
    assert.deepStrictEqual(files.lines('a\r\nb\nc\rd'), ['a', 'b', 'c', 'd']);
    assert.strictEqual(files.readText(path.join(d, 'bin.dat')), null);
    assert.strictEqual(files.readText(path.join(d, 'a.md'), 3), null);
    assert.strictEqual(files.readText(path.join(d, 'nope')), null);
    assert.strictEqual(files.readText(d), null);
    assert.deepStrictEqual(files.gitTags(d), []);
    assert.strictEqual(files.git(d, ['rev-parse', '--verify', 'no-such-ref']), null);
    assert.deepStrictEqual(files.listFiles(path.join(d, 'missing')), []);
  } finally { rm(d); }
});
