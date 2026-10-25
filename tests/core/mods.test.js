'use strict';
// Законы модов (этап 5): оформление Мастерской Teardown и ETS2/ATS, разбор итогов ci_all.py.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fc = require('fast-check');
const mods = require('../../src/core/analyzers/mods');
const modsRun = require('../../src/core/tests/mods-run');
const docs = require('../../src/core/analyzers/docs');
const { makeContext } = require('../../src/core/context');
const { tmpDir, rm, writeFiles, treeHash, QUIET } = require('./helpers');

// PNG-заголовок нужного размера (картинка не рисуется, размер читается из IHDR).
function png(w, h, bytes = 64) {
  const b = Buffer.alloc(Math.max(bytes, 33));
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

// JPEG: SOI + SOF0 с размерами.
function jpg(w, h) {
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return b;
}

const GH = ['https://', 'github', '.com/x/y'].join('');

function teardownProject() {
  const d = tmpDir('ps-td-');
  const info = (extra) => ['name = X', 'author = A', 'description = Big tool', 'en_description = Big tool', 'ru_description = Большой инструмент', 'preview = preview.png', extra || ''].join('\n');
  writeFiles(d, {
    'good/mod/info.txt': info(),
    'good/mod/main.lua': 'function init() end\n',
    'good/tests/launch_law.lua': '-- law\n',
    'nolang/mod/info.txt': ['name = Y', 'description = Only English', 'preview = preview.png'].join('\n'),
    'nolang/mod/main.lua': '',
    'link/mod/info.txt': info().replace('Big tool', `Big tool, code at ${GH}`),
    'link/mod/main.lua': '',
    'noinfo/mod/main.lua': '',
  });
  fs.writeFileSync(path.join(d, 'good/mod/preview.png'), png(1024, 576));
  fs.writeFileSync(path.join(d, 'nolang/mod/preview.png'), png(300, 300));
  fs.writeFileSync(path.join(d, 'link/mod/preview.png'), png(1024, 1024, 1024 * 1024 + 10));
  return d;
}

test('image size: PNG and JPEG headers, garbage - null', () => {
  const d = tmpDir();
  try {
    fs.writeFileSync(path.join(d, 'a.png'), png(640, 360));
    fs.writeFileSync(path.join(d, 'b.jpg'), jpg(276, 162));
    fs.writeFileSync(path.join(d, 'c.txt'), 'not an image');
    assert.deepStrictEqual(mods.imageSize(path.join(d, 'a.png')).w, 640);
    assert.deepStrictEqual([mods.imageSize(path.join(d, 'b.jpg')).w, mods.imageSize(path.join(d, 'b.jpg')).h], [276, 162]);
    assert.strictEqual(mods.imageSize(path.join(d, 'c.txt')), null);
    assert.strictEqual(mods.imageSize(path.join(d, 'none.png')), null);
  } finally { rm(d); }
});

test('law: any JPEG size is read back exactly', () => {
  const d = tmpDir();
  try {
    fc.assert(fc.property(fc.integer({ min: 1, max: 9000 }), fc.integer({ min: 1, max: 9000 }), (w, h) => {
      const f = path.join(d, 'x.jpg');
      fs.writeFileSync(f, jpg(w, h));
      const s = mods.imageSize(f);
      assert.deepStrictEqual([s.w, s.h], [w, h]);
    }), { numRuns: 60, seed: 9 });
  } finally { rm(d); }
});

test('Teardown: info.txt, two languages, no GitHub links, preview size and weight; read only', () => {
  const d = teardownProject();
  try {
    const before = treeHash(d);
    const r = mods.analyze(makeContext(d));
    assert.strictEqual(treeHash(d), before);
    assert.strictEqual(r.kind, 'Teardown');
    assert.deepStrictEqual(r.mods, ['good', 'link', 'noinfo', 'nolang']);
    const got = r.findings.map((f) => `${f.rule}|${f.params.mod}`).sort();
    assert.deepStrictEqual(got, ['mods.github|link', 'mods.lang|nolang', 'mods.noInfo|noinfo', 'mods.preview|link', 'mods.preview|nolang']);
    assert.strictEqual(r.findings.find((f) => f.rule === 'mods.lang').params.missing, 'RU');
    assert.match(r.findings.find((f) => f.rule === 'mods.preview' && f.params.mod === 'link').text.ru.title, /больше 1 МБ/);
    assert.ok(r.checks.every((c) => c.status === 'fail'));
    const sec = docs.analyze(d, {});
    assert.ok(sec.findings.some((f) => f.rule === 'mods.github'), 'mod findings go to the Docs section');
    assert.ok(sec.checks.some((c) => c.id === 'modsLang'));
  } finally { rm(d); }
});

test('ETS2/ATS: workshop.json ru/en, icon 276x162, links in description.txt', () => {
  const d = tmpDir('ps-scs-');
  try {
    writeFiles(d, {
      'mods/money/mod.json': '{"package":"m"}',
      'mods/money/workshop.json': JSON.stringify({ en: ['Pay x10'], ru: ['Оплата x10'] }),
      'mods/money/description.txt': 'Pay x10',
      'mods/fuel/mod.json': '{"package":"f"}',
      'mods/fuel/workshop.json': JSON.stringify({ en: ['No fuel'], ru: [] }),
      'mods/fuel/description.txt': `No fuel. ${GH}`,
    });
    fs.writeFileSync(path.join(d, 'mods/money/mod_icon.jpg'), jpg(276, 162));
    fs.writeFileSync(path.join(d, 'mods/fuel/mod_icon.jpg'), jpg(300, 200));
    const r = mods.analyze(makeContext(d));
    assert.strictEqual(r.kind, 'ETS2/ATS');
    assert.deepStrictEqual(r.findings.map((f) => `${f.rule}|${f.params.mod}`).sort(), ['mods.github|fuel', 'mods.icon|fuel', 'mods.lang|fuel']);
    assert.strictEqual(r.findings.find((f) => f.rule === 'mods.icon').params.size, '300x200');
  } finally { rm(d); }
});

test('MudRunner: WORKSHOP.md without links is fine; not a mod project - nothing', () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'WORKSHOP.md': '# How to upload\n', 'mods/fuel/x.xml': '<x/>' });
    const r = mods.analyze(makeContext(d));
    assert.strictEqual(r.kind, 'MudRunner');
    assert.deepStrictEqual(r.findings, []);
    writeFiles(d, { 'WORKSHOP.md': `See ${GH}\n` });
    assert.strictEqual(mods.analyze(makeContext(d)).findings[0].rule, 'mods.github');
    const e = tmpDir();
    writeFiles(e, { 'main.py': '' });
    assert.strictEqual(mods.analyze(makeContext(e)), null);
    rm(e);
  } finally { rm(d); }
});

test('ci_all.py output becomes tests: per-mod checks and global laws', () => {
  const out = 'upload check self-test: OK\nkey law: FAIL\n  KEY CLASH: q\noptions labels: OK\ncatapult: check_mod OK\ncatapult: upload check OK\ncatapult: launch_law.lua OK\ndrone: speed_law.lua FAIL\nALL CHECKS: 2 failed: key law, drone/speed_law.lua\n';
  const p = modsRun.parseCiAll(out);
  assert.deepStrictEqual(p.summary.total, 7);
  assert.deepStrictEqual(p.summary.failed, 2);
  assert.ok(p.tests.some((t) => t.name === 'drone: speed_law.lua' && t.status === 'failed'));
  assert.strictEqual(modsRun.parseCiAll('nothing').summary, null);
});

test('mods run: ci_all.py and the .scs build in a copy; no game - not checked; not a mod project - not found', async () => {
  const d = tmpDir('ps-mrun-');
  try {
    writeFiles(d, { '_shared/tdlib/ci_all.py': 'print("x: check_mod OK")\nprint("x: a_law.lua FAIL")\n', 'tools/build_mods.py': 'import sys\nprint("game folder not found: C:/Steam")\nsys.exit(2)\n' });
    const ctx = makeContext(d);
    const r = await modsRun.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), python: { exe: process.platform === 'win32' ? 'python' : 'python3' } });
    assert.deepStrictEqual({ t: r.summary.total, f: r.summary.failed }, { t: 2, f: 1 });
    assert.ok(r.notes.includes('game-missing'));
    const e = tmpDir();
    writeFiles(e, { 'a.py': '' });
    const n = makeContext(e);
    assert.strictEqual((await modsRun.analyze(e, { files: n.files, read: (f) => n.read(f) })).found, false);
    rm(e);
  } finally { rm(d); }
});

test('Lua tests count in the static part of the Tests section; *_law names are laws', () => {
  const testsSection = require('../../src/core/analyzers/tests');
  const d = teardownProject();
  try {
    const r = testsSection.analyze(d, { ...QUIET });
    assert.strictEqual(r.facts.count, 1);
    assert.strictEqual(r.facts.laws, true);
    assert.ok(!r.findings.some((f) => f.rule === 'tests.none'));
  } finally { rm(d); }
});

test('tests section: a mod build that needs the game is not "tests did not run"', () => {
  const testsSection = require('../../src/core/analyzers/tests');
  const d = teardownProject();
  try {
    const r = testsSection.analyze(d, { ...QUIET, testRuns: { mods: { lang: 'mods', found: true, ran: false, notes: ['game-missing'] } } });
    assert.ok(!r.findings.some((f) => f.rule === 'tests.notRun'));
    const b = testsSection.analyze(d, { ...QUIET, testRuns: { mods: { lang: 'mods', found: true, ran: false, notes: ['no-python'] } } });
    assert.strictEqual(b.findings.find((f) => f.rule === 'tests.notRun').params.lang.ru, 'моды');
  } finally { rm(d); }
});

test('Teardown preview: missing file, not a picture; mods run: cancel, no Python, a failed build', async () => {
  const d = tmpDir('ps-td2-');
  try {
    writeFiles(d, {
      'a/mod/info.txt': 'name = A\ndescription = x\nru_description = у\n',
      'b/mod/info.txt': 'name = B\ndescription = x\nru_description = у\npreview = p.jpg\n',
      'b/mod/p.jpg': 'not a picture',
    });
    const r = mods.analyze(makeContext(d));
    const probs = r.findings.filter((f) => f.rule === 'mods.preview').map((f) => `${f.params.mod}:${f.params.problem.en}`).sort();
    assert.deepStrictEqual(probs, ['a:no preview file', 'b:not a PNG/JPEG picture']);
    writeFiles(d, { '_shared/tdlib/ci_all.py': '', 'tools/build_mods.py': '' });
    const ctx = makeContext(d);
    const go = (answer) => modsRun.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async () => answer });
    assert.deepStrictEqual((await go({ cancelled: true })).notes, ['cancelled']);
    assert.deepStrictEqual((await go({ error: 'ENOENT' })).notes, ['no-python']);
    let n = 0;
    const two = await modsRun.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async () => (++n === 1 ? { code: 0, stdout: 'a: check_mod OK\n', stderr: '' } : { code: 2, stdout: 'BUILD FAILED: bad patch', stderr: '', ms: 1200 }) });
    assert.deepStrictEqual({ t: two.summary.total, f: two.summary.failed }, { t: 2, f: 1 });
    assert.match(two.output, /BUILD FAILED/);
    let k = 0;
    const cancelBuild = await modsRun.analyze(d, { files: ctx.files, read: (f) => ctx.read(f), runAsync: async () => (++k === 1 ? { code: 0, stdout: '', stderr: '' } : { cancelled: true }) });
    assert.ok(cancelBuild.notes.includes('cancelled'));
  } finally { rm(d); }
});
