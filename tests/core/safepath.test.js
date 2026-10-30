'use strict';
// /api/source не выходит за корень проекта (ревью 30.10, Б16): «..», абсолютные пути, другой диск,
// UNC, кодированные косые, symlink/junction наружу, чужой корень. Закон-инвариант на случайных входах.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const fc = require('fast-check');
const { start } = require('../../src/server/server');
const { fileInside, rootAllowed, within } = require('../../src/core/safepath');
const { QUIET, tmpDir, rm, writeFiles, fixtureRepo } = require('./helpers');

function request(port, { method = 'GET', url = '/', headers = {}, body = null, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, method, path: url, headers: Object.assign({ Host: `${host}:${port}` }, headers) }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* не JSON */ }
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

// Ссылка-папка: junction на Windows (без прав администратора), symlink в остальных.
function linkDir(target, link) {
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}
function unlinkDir(link) {
  try { fs.unlinkSync(link); } catch { try { fs.rmdirSync(link); } catch { /* уже нет */ } }
}

const OUTSIDE_MARK = 'outside-marker-text';

test('/api/source: only inside a known project; no way out by .., absolute, other drive, UNC, links, foreign root', async () => {
  const root = tmpDir('ps-src-');
  const outside = tmpDir('ps-src-out-');
  writeFiles(outside, { 'secret.txt': OUTSIDE_MARK, 'sub/secret.txt': OUTSIDE_MARK });
  const proj = fixtureRepo('good', [], path.join(root, 'Projects', 'Apps', 'Good'));
  const other = path.join(root, 'NotAProject');
  writeFiles(other, { 'secret.txt': OUTSIDE_MARK });
  const link = path.join(proj, 'link');
  linkDir(outside, link);
  const server = await start({ ...QUIET, port: 0, projectsRoot: path.join(root, 'Projects'), owners: [], skip: [] });
  const port = server.address().port;
  const src = (p, f) => request(port, { url: `/api/source?path=${encodeURIComponent(p)}&file=${encodeURIComponent(f)}` });
  try {
    // Проект из списка: файл отдаётся.
    const ok = await src(proj, 'README.md');
    assert.strictEqual(ok.status, 200);
    assert.match(ok.json.text, /^# Sample/);
    assert.strictEqual((await src(proj, 'none.md')).status, 404);
    // Чужой корень (папка есть, но это не проект и не оценена) - 403, даже если файл внутри него.
    assert.strictEqual((await src(other, 'secret.txt')).status, 403, 'a folder that is not a project');
    assert.strictEqual((await src(outside, 'secret.txt')).status, 403, 'any folder of the disk');
    // Попытки выхода из проекта.
    const attacks = [
      '../NotAProject/secret.txt', '..\\..\\..\\NotAProject\\secret.txt', path.join(outside, 'secret.txt'),
      outside.replace(/^([A-Za-z]):\\/, '$1:') + '\\secret.txt', '//127.0.0.1/c$/Windows/win.ini', '\\\\?\\' + path.join(outside, 'secret.txt'),
      'link/secret.txt', 'link\\sub\\secret.txt', './link/../link/secret.txt', 'README.md\0.txt', '',
    ];
    for (const a of attacks) {
      const r = await src(proj, a);
      assert.notStrictEqual(r.status, 200, `escape by ${JSON.stringify(a)}`);
      assert.ok(!r.text.includes(OUTSIDE_MARK), `outside text leaked by ${JSON.stringify(a)}`);
    }
    // Оценённая в этой сессии папка становится известной - её файлы можно смотреть.
    await request(port, { method: 'POST', url: '/api/score', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: other }) });
    assert.strictEqual((await src(other, 'secret.txt')).status, 200, 'scored in this session');
  } finally {
    await new Promise((r) => server.close(r));
    unlinkDir(link);
    rm(root); rm(outside);
  }
});

test('phone access: score and deep run only for known projects', async () => {
  const root = tmpDir('ps-src-lan-');
  const proj = fixtureRepo('good', [], path.join(root, 'Projects', 'Good'));
  const other = path.join(root, 'Other');
  writeFiles(other, { 'a.txt': 'x' });
  const settings = { ...QUIET, port: 0, projectsRoot: path.join(root, 'Projects'), owners: [], skip: [], lanHost: '127.0.0.3', lanRun: () => ({ code: 0 }) };
  const server = await start(settings);
  const port = server.address().port;
  const json = { 'Content-Type': 'application/json' };
  try {
    const on = await request(port, { method: 'POST', url: '/api/lan', headers: json, body: '{"enable":true}' });
    assert.strictEqual(on.status, 200);
    const key = on.json.url.split('key=')[1];
    const lanPost = (url, p) => request(port, { host: '127.0.0.3', method: 'POST', url, headers: Object.assign({ 'X-PS-Key': key }, json), body: JSON.stringify({ path: p, parts: { tests: false } }) });
    assert.strictEqual((await lanPost('/api/score', other)).status, 403, 'phone: not a project');
    assert.strictEqual((await lanPost('/api/deep', other)).status, 403, 'phone: deep, not a project');
    assert.strictEqual((await lanPost('/api/score', proj)).status, 200, 'phone: a project from the list');
    // С самого ПК можно оценить любую папку (путь вводит сам Алексей).
    assert.strictEqual((await request(port, { method: 'POST', url: '/api/score', headers: json, body: JSON.stringify({ path: other }) })).status, 200);
    await request(port, { method: 'POST', url: '/api/lan', headers: json, body: '{"enable":false}' });
  } finally {
    await new Promise((r) => server.close(r));
    rm(root);
  }
});

// Закон: что бы ни пришло в file, найденный файл лежит внутри настоящего корня (или null).
test('law: fileInside never returns a path outside the real root (random paths, seed)', () => {
  const root = tmpDir('ps-src-law-');
  const outside = tmpDir('ps-src-law-out-');
  writeFiles(root, { 'a.txt': '1', 'd/b.txt': '2', 'd/e/c.txt': '3' });
  writeFiles(outside, { 'a.txt': OUTSIDE_MARK, 'd/b.txt': OUTSIDE_MARK });
  const link = path.join(root, 'd', 'out');
  linkDir(outside, link);
  const realRoot = fs.realpathSync.native(root);
  const seg = fc.constantFrom('..', '.', 'a.txt', 'd', 'e', 'b.txt', 'c.txt', 'out', '', '%2e%2e', '..\\..', 'C:', '\\\\srv', path.basename(outside), '\0');
  const sep = fc.constantFrom('/', '\\');
  const relArb = fc.tuple(fc.array(fc.tuple(seg, sep), { maxLength: 8 }), fc.constantFrom('', '/', '\\', 'C:\\', 'D:', '\\\\?\\'))
    .map(([parts, pre]) => pre + parts.map(([s, sp]) => s + sp).join('').replace(/[\\/]$/, ''));
  try {
    let found = 0;
    fc.assert(fc.property(relArb, (rel) => {
      const f = fileInside(root, rel);
      if (f === null) return true;
      found++;
      assert.ok(within(f, realRoot), `${rel} -> ${f}`);
      assert.ok(!fs.statSync(f).isFile() || !fs.readFileSync(f, 'utf8').includes(OUTSIDE_MARK), `${rel} read a file outside`);
      return true;
    }), { seed: 3010, numRuns: 1500 });
    assert.ok(found > 0, 'the generator also hits real files inside');
    assert.strictEqual(fileInside(root, 'd/out/a.txt'), null, 'junction out');
    assert.strictEqual(fileInside(root, 'd/b.txt'), fs.realpathSync.native(path.join(root, 'd', 'b.txt')));
    assert.strictEqual(fileInside(path.join(root, 'a.txt'), 'x'), null, 'root is a file');
    assert.strictEqual(fileInside(path.join(root, 'none'), 'a.txt'), null, 'no root');
    assert.strictEqual(fileInside(root, null), null);
    assert.strictEqual(rootAllowed(root, [outside]), null);
    assert.strictEqual(rootAllowed(root, [path.join(root, '.')]), realRoot);
    assert.strictEqual(rootAllowed('', [root]), null);
    assert.strictEqual(rootAllowed(path.join(root, 'none'), [root]), null);
    assert.ok(within(root, root, true) && !within(root, root));
  } finally {
    unlinkDir(link);
    rm(root); rm(outside);
  }
});
