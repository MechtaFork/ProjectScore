'use strict';
// Законы раздела «Вид» и текстов интерфейса (этап 7). Снимки - только headless Chromium,
// окно на экране не появляется, захват мыши заглушён.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const texts = require('../../src/core/analyzers/texts');
const look = require('../../src/core/analyzers/look');
const webRun = require('../../src/core/look/web-run');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, treeHash, QUIET } = require('./helpers');

const DASH = '—';

test('texts: typos, untranslated English strings, plurals, decimal dots, long dashes - in interface files only', () => {
  const d = tmpDir('ps-txt-');
  try {
    writeFiles(d, {
      'web/i18n.js': [
        'window.T = {',
        "  ru: { a: 'Сохранить файл', b: 'Найдено {count} файлов', c: 'Размер 1.5 МБ', d: 'Вообщем готово', e: 'Готово " + DASH + " всё' },",
        "  en: { a: 'Save the file', b: 'Found {count} files', c: 'Size 1.5 %', f: 'Ещё не переведено' },",
        '};',
      ].join('\n'),
      'web/ok.js': "const msg = 'recieve'; // projectscore: ignore\n",
      'src/core/logic.js': "const s = 'вообщем это не интерфейс';\n",
      'docs/notes.md': 'вообщем\n',
    });
    const r = texts.analyze(makeContext(d));
    const by = (rule) => r.findings.find((f) => f.rule === rule);
    assert.match(by('texts.typo').params.list, /web\/i18n\.js:2 «Вообщем» -> в общем/);
    assert.strictEqual(by('texts.typo').params.count, 1, 'logic files and docs are not interface');
    assert.match(by('texts.untranslated').params.list, /web\/i18n\.js:3 «Ещё не переведено»/);
    assert.strictEqual(by('texts.untranslated').params.count, 1, 'Russian block strings are not untranslated');
    assert.match(by('texts.plural').params.list, /\{count\} файлов/);
    assert.match(by('texts.ruDot').params.list, /1\.5 МБ/);
    assert.strictEqual(by('texts.ruDot').params.count, 1, 'the dot in English is fine');
    assert.ok(by('texts.dash'));
    assert.ok(r.checks.every((c) => c.status === 'fail'));
  } finally { rm(d); }
});

test('law: a number after a colon never triggers the plural rule; a placeholder before the genitive plural always does', () => {
  fc.assert(fc.property(fc.constantFrom('файлов', 'ошибок', 'тестов', 'минут', 'проектов'), fc.constantFrom('{count}', '${n}', '%d', '{0}'), (word, ph) => {
    assert.ok(texts.PLURAL_RE.test(`Найдено ${ph} ${word}`));
    assert.ok(!texts.PLURAL_RE.test(`Найдено ${word}: ${ph}`));
    assert.ok(!texts.PLURAL_RE.test(`Итог: ${word} нет`));
  }), { numRuns: 60, seed: 21 });
});

test('В4: a CONSTANT before the word is not a plural finding (one number, form chosen for it); the next real slot still is', () => {
  fc.assert(fc.property(fc.constantFrom('строк', 'файлов', 'минут'), fc.constantFrom('{MAX_OUTPUT_LINES}', '${MAX_LINES}', '{LIMIT}', '${ N2 }'), (word, c) => {
    assert.strictEqual(texts.pluralHit(`показано ${c} ${word}`), null);
    assert.strictEqual(texts.pluralHit(`${c} ${word} и {n} ${word}`), `{n} ${word}`);
  }), { numRuns: 40, seed: 4 });
  for (const s of ['{n} строк', '${count} файлов', '%d минут', '{0} тестов', '{Max} строк', '{max_lines} строк'])
    assert.ok(texts.pluralHit(s), 'не константа: ' + s);
});

test('texts: XAML attributes are interface strings; no interface - nothing', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'App/MainWindow.xaml': '<Window Title="Програма"><Button Content="OK"/></Window>\n' });
    const r = texts.analyze(makeContext(d));
    assert.match(r.findings[0].params.list, /«Програма» -> программа/);
    assert.strictEqual(r.checks.find((c) => c.id === 'translation').status, 'na');
    const e = tmpDir();
    writeFiles(e, { 'src/core/x.py': 'x = "if"\n' });
    assert.strictEqual(texts.analyze(makeContext(e)), null);
    rm(e);
  } finally { rm(d); }
});

const PAGE = [
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title>',
  '<style>body{background:#ffffff;color:#111;font:16px sans-serif;margin:0} .pale{color:#cccccc} .tiny{font-size:10px}',
  '.wide{width:900px;white-space:nowrap} .a{position:absolute;top:100px;left:10px} .b{position:absolute;top:104px;left:14px} .btn{width:20px;height:20px}</style></head>',
  '<body><h1>Title</h1><p class="pale">Pale text</p><p class="tiny">Tiny text</p><div class="wide">A very wide line of text</div>',
  '<span class="a">First</span><span class="b">Second</span><button class="btn"></button><img src="x.png"><input id="q">',
  '<script>throw new Error("boom on load")</script></body></html>',
].join('\n');

test('headless look: contrast, tiny font, side scroll, overlap, unnamed button, alt, input label, small taps, JS error; shots outside the project', async () => {
  const d = tmpDir('ps-look-');
  const shots = tmpDir('ps-shots-');
  try {
    writeFiles(d, { 'index.html': PAGE, 'tests/look.test.js': "test('x', () => { assert.ok(1); });\n" });
    const before = treeHash(d);
    const ctx = makeContext(d);
    const r = await webRun.analyze(d, { files: ctx.files, shotsDir: shots, sizes: [{ width: 360, height: 740, mobile: true }, { width: 1280, height: 800 }], schemes: ['light'], settleMs: 50 });
    assert.strictEqual(treeHash(d), before, 'the project was changed');
    assert.ok(r.ran);
    const kinds = new Set(r.problems.map((p) => p.kind));
    for (const k of ['contrast', 'font', 'scroll', 'overlap', 'unnamed', 'alt', 'field', 'tap']) assert.ok(kinds.has(k), `${k}: ${JSON.stringify([...kinds])}`);
    assert.ok(!r.problems.some((p) => p.kind === 'tap' && p.size === 1280), 'taps only on a phone');
    assert.ok(r.errors.some((e) => /boom on load/.test(e.text)));
    assert.strictEqual(r.shots.length, 2);
    assert.ok(r.shots.every((s) => s.file.startsWith(shots) && fs.statSync(s.file).size > 1000));
    const sec = look.analyze(d, { ...QUIET, lookRun: r });
    const rules = sec.findings.map((f) => `${f.rule}:${f.params.what ? f.params.what.en : ''}`);
    assert.ok(rules.includes('look.problem:contrast below WCAG AA'));
    assert.ok(rules.some((x) => x.startsWith('look.errors')));
    assert.ok(rules.includes('look.a11y:buttons and links without a name'), 'static markup check');
    assert.ok(rules.includes('look.a11y:images without alt'));
    assert.ok(rules.includes('look.noLaws:'), 'the project tests have no readability laws');
    assert.strictEqual(sec.shots.length, 2);
  } finally { rm(d); rm(shots); }
});

test('headless look: a clean page has no problems; static server refuses paths outside the project', async () => {
  const d = tmpDir('ps-look2-');
  try {
    writeFiles(d, { 'web/index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ok</title><style>body{background:#fff;color:#111;font:16px sans-serif} button{min-width:48px;min-height:48px}</style></head><body><h1>Clean</h1><p>Readable <b>text</b>.</p><button>Go</button><label for="n">Name</label><input id="n"></body></html>', 'secret.txt': 'x' });
    const ctx = makeContext(d);
    const r = await webRun.analyze(d, { files: ctx.files, sizes: [{ width: 360, height: 740, mobile: true }], schemes: ['dark'], settleMs: 20 });
    assert.deepStrictEqual(r.problems.map((p) => p.kind), ['viewport'], 'no meta viewport is the only problem');
    assert.deepStrictEqual(r.errors, []);
    const server = await webRun.serve(d);
    try {
      const port = server.address().port;
      const get = (p) => new Promise((ok) => require('http').get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); ok(res.statusCode); }));
      assert.strictEqual(await get('/web/index.html'), 200);
      assert.strictEqual(await get('/..%2F..%2Fwindows%2Fwin.ini'), 403);
      assert.strictEqual(await get('/nope.html'), 404);
    } finally { server.close(); }
  } finally { rm(d); }
});

test('look section: UI kinds; Qt without a hook is not checked, never opened; no UI - not needed', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'app/win.py': 'from PySide6.QtWidgets import QWidget\n', 'tests/test_look.py': 'def test_contrast():\n    assert True\n' });
    let r = look.analyze(d, { ...QUIET });
    assert.deepStrictEqual(r.ui, ['Qt']);
    assert.strictEqual(r.checks.find((c) => c.id === 'screens').note.en, 'no way to snapshot the Qt window invisibly - visible windows are never opened');
    assert.strictEqual(r.checks.find((c) => c.id === 'lookLaws').status, 'ok');
    writeFiles(d, { 'index.html': '<html><body><button>x</button></body></html>' });
    r = look.analyze(d, { ...QUIET });
    assert.strictEqual(r.checks.find((c) => c.id === 'screens').note.en, 'press "Check the look"');
    const e = tmpDir();
    writeFiles(e, { 'lib.py': 'x = 1\n' });
    assert.strictEqual(look.analyze(e, { ...QUIET }).score, null);
    rm(e);
  } finally { rm(d); }
});

test('own texts: decimal numbers are written with a comma in Russian and a dot in English', () => {
  require('../../src/core/analyzers/tests');
  const msg = require('../../src/core/messages');
  const r = msg.render('tests.coverCore', { pct: 83.4, lang: 'Python' });
  assert.match(r.ru.title, /83,4 %/);
  assert.match(r.en.title, /83\.4 %/);
});
