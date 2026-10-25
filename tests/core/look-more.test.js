'use strict';
// Вид и тексты: ветви покрупнее законов этапа 7 - нет страниц, отмена, ошибка загрузки,
// снимки через сервер, deep с «Снять вид», разные окна проекта, resx.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const webRun = require('../../src/core/look/web-run');
const look = require('../../src/core/analyzers/look');
const texts = require('../../src/core/analyzers/texts');
const { deepScore } = require('../../src/core/deep');
const { start } = require('../../src/server/server');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, QUIET } = require('./helpers');

test('web run: no pages - not found; cancelled before the first page; entry pages order', async () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'lib.js': '' });
    assert.strictEqual((await webRun.analyze(d, { files: ['lib.js'] })).found, false);
    writeFiles(d, { 'index.html': '<html><body>x</body></html>' });
    const ac = new AbortController();
    ac.abort();
    const r = await webRun.analyze(d, { files: ['index.html'], signal: ac.signal });
    assert.deepStrictEqual(r.notes, ['cancelled']);
    assert.deepStrictEqual(webRun.entryPages(['docs/index.html', 'index.html', 'web/index.html']), ['index.html', 'web/index.html', 'docs/index.html']);
    assert.deepStrictEqual(webRun.entryPages(['game.html', 'tests/x.html', 'a/b/c.html']), ['game.html']);
  } finally { rm(d); }
});

test('deep with "check the look": shots in the shots folder, served by the server only from there', async () => {
  const d = tmpDir('ps-deeplook-');
  const shots = tmpDir('ps-shots2-');
  let server;
  try {
    writeFiles(d, { 'index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>x</title></head><body style="background:#fff;color:#000;font:16px sans-serif"><p>Hello</p></body></html>' });
    const steps = [];
    const rep = await deepScore(d, { ...QUIET, shotsRoot: shots, parts: { look: true }, onProgress: (s) => steps.push(s) });
    const sec = rep.sections.find((s) => s.id === 'look');
    assert.strictEqual(sec.shots.length, 6);
    assert.ok(sec.shots.every((s) => s.file.startsWith(shots)));
    assert.ok(steps.includes('look.web'));
    server = await start({ port: 0, projectsRoot: d, owners: [], skip: [], ...QUIET, shotsRoot: shots });
    const port = server.address().port;
    const get = (p) => new Promise((ok) => http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, (res) => { res.resume(); ok([res.statusCode, res.headers['content-type']]); }));
    assert.deepStrictEqual(await get(`/api/shot?file=${encodeURIComponent(sec.shots[0].file)}`), [200, 'image/png']);
    assert.strictEqual((await get(`/api/shot?file=${encodeURIComponent(path.join(d, 'index.html'))}`))[0], 403);
    assert.strictEqual((await get(`/api/shot?file=${encodeURIComponent(path.join(shots, 'none.png'))}`))[0], 404);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    rm(d); rm(shots);
  }
});

test('look section: WPF and Electron windows are named; unknown problem kinds are kept as minor', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'App/Main.xaml': '<Window/>', 'package.json': '{"devDependencies":{"electron":"30"}}' });
    const r = look.analyze(d, { ...QUIET });
    assert.deepStrictEqual(r.ui.sort(), ['Electron', 'WPF']);
    assert.match(r.checks.find((c) => c.id === 'screens').note.en, /Electron|WPF/);
    writeFiles(d, { 'index.html': '<html><body><input type="text"><button title="x"></button></body></html>' });
    const run = { ran: true, problems: [{ kind: 'weird', label: 'x', size: 360, scheme: 'dark' }], errors: [], shots: [] };
    const s = look.analyze(d, { ...QUIET, lookRun: run });
    const f = s.findings.find((x) => x.rule === 'look.problem');
    assert.strictEqual(f.level, 'V');
    assert.match(f.text.ru.fix, /тёмная/);
    assert.ok(s.findings.some((x) => x.rule === 'look.a11y' && x.params.what.en === 'inputs without a label'));
  } finally { rm(d); }
});

test('texts: resx values; no strings in interface files - nothing', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'App/Strings.resx': '<root><data name="a"><value>Сохранить коментарий</value></data></root>' });
    const r = texts.analyze(makeContext(d));
    assert.match(r.findings[0].params.list, /коментарий/);
    writeFiles(d, { 'App/Strings.resx': '<root></root>' });
    assert.strictEqual(texts.analyze(makeContext(d)), null);
    assert.deepStrictEqual(texts.englishBlocks("const T = { en: { a: 'x' } };").length, 1);
  } finally { rm(d); }
});

test('web run: a page that fails to load is an error, not a crash', async () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'index.html': '<html><head><meta name="viewport" content="width=device-width"></head><body><script>location.href = "http://127.0.0.1:1/nowhere";</script><p>x</p></body></html>' });
    const r = await webRun.analyze(d, { files: ['index.html'], sizes: [{ width: 800, height: 600 }], schemes: ['light'], settleMs: 300 });
    assert.ok(r.ran);
    assert.ok(Array.isArray(r.errors));
    assert.ok(fs.existsSync(d));
  } finally { rm(d); }
});

test('texts: clean interface strings - every check is fine; ignore marks and one-letter strings are skipped', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'web/i18n.js': "const T = {\n  ru: { a: 'Сохранить', b: 'Файлов: {count}', c: 'x' },\n  en: { a: 'Save', b: 'Files: {count}', z: 'Русский' }, // projectscore: ignore\n};\n" });
    const r = texts.analyze(makeContext(d));
    assert.deepStrictEqual(r.findings, []);
    assert.ok(r.checks.every((c) => c.status === 'ok'), JSON.stringify(r.checks.map((c) => c.status)));
  } finally { rm(d); }
});
