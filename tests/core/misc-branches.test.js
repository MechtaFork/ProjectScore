'use strict';
// Мелкие ветви, которые законы покрупнее не задевают: тексты с параметрами на двух языках,
// повтор ключей, отмена долгой оценки, тайм-аут и отмена прогона JS.

const test = require('node:test');
const assert = require('node:assert');
const msg = require('../../src/core/messages');
const { deepScore } = require('../../src/core/deep');
const jr = require('../../src/core/tests/js-run');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, FIXTURES, QUIET } = require('./helpers');
const path = require('path');

test('messages: bilingual params, unknown params stay, unknown rule and note throw, duplicates refused', () => {
  assert.strictEqual(msg.fill('a {x} {y}', { x: { ru: 'р', en: 'e' } }, 'en'), 'a e {y}');
  assert.strictEqual(msg.fill('a {x}', { x: { ru: 'р' } }, 'en'), 'a р', 'missing language falls back to Russian');
  assert.strictEqual(msg.fill('a {x}', null, 'ru'), 'a {x}');
  assert.throws(() => msg.render('no.such.rule', {}));
  assert.throws(() => msg.note('no-such-note'));
  assert.throws(() => msg.register({ checks: { readme: { ru: 'другое', en: 'other' } } }), /duplicate/);
  msg.register({ checks: { readme: msg.CHECKS.readme } });
  msg.register({});
});

test('deep score: an aborted signal skips the runs, no parts - just the quick score', async () => {
  const ac = new AbortController();
  ac.abort();
  const r = await deepScore(path.join(FIXTURES, 'good'), { ...QUIET, signal: ac.signal });
  assert.strictEqual(r.tool, 'ProjectScore');
  const q = await deepScore(path.join(FIXTURES, 'good'), { ...QUIET, parts: {} });
  assert.strictEqual(q.sections.find((s) => s.id === 'tests').runs, undefined);
});

test('JS run: cancelled and timed out unit runs are said; nothing parsed - output kept', async () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node --test' } }), 'tests/a.test.js': "test('a', () => { assert.ok(1); });\n" });
    const ctx = makeContext(d);
    const go = (answer) => jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async () => answer });
    assert.deepStrictEqual((await go({ cancelled: true, stdout: '', stderr: '' })).notes, ['cancelled']);
    const t = await go({ timedOut: true, code: null, stdout: 'garbage', stderr: '' });
    assert.ok(t.notes.includes('timeout'));
    assert.strictEqual(t.ran, false);
    assert.match(t.output, /garbage/);
    const ac = new AbortController();
    ac.abort();
    const a = await jr.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), signal: ac.signal });
    assert.strictEqual(a.ran, false);
    writeFiles(d, { 'package.json': JSON.stringify({ name: 'x', scripts: { start: 'node .' } }) });
    const n = makeContext(d);
    assert.deepStrictEqual((await jr.analyze(d, { files: n.files, read: (f) => n.read(f) })).notes, ['no-test-script']);
  } finally { rm(d); }
});

test('health: git commands that fail give "not checked", never a crash or a false finding', () => {
  const health = require('../../src/core/analyzers/health');
  const { git } = require('./helpers');
  const d = tmpDir();
  try {
    writeFiles(d, { 'a.txt': 'a' });
    git(d, 'init', '-q');
    const r = health.analyze(d, { memoryRoot: null, run: () => ({ code: 1, stdout: '' }) });
    assert.strictEqual(r.health.findings.length, 0);
    assert.ok(r.health.checks.every((c) => c.status === 'skip' || c.status === 'na'), JSON.stringify(r.health.checks.map((c) => c.status)));
    const odd = health.analyze(d, { memoryRoot: null, run: (cmd, args) => (args[0] === 'cat-file' ? { code: 1, stdout: '' } : args[0] === 'rev-list' ? { code: 0, stdout: 'x\n' } : args[0] === 'worktree' ? { code: 0, stdout: 'worktree /main\n\nworktree /gone\nHEAD abc\nprunable gitdir file points to non-existent location\n' } : { code: 1, stdout: '' }) });
    assert.strictEqual(odd.health.checks.find((c) => c.id === 'bigFiles').status, 'skip');
    assert.strictEqual(odd.health.findings.find((f) => f.rule === 'health.worktrees').params.list, 'gone');
  } finally { rm(d); }
});
