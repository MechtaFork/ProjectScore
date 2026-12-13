'use strict';
// Сервер (настоящий http на 127.0.0.1, порт 0) и консоль.

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fc = require('fast-check');
const { start, readFileRetry } = require('../../src/server/server');
const { main, parseArgs } = require('../../src/cli');
const { scoreProject } = require('../../src/core/report');
const { QUIET, FIXTURES, tmpDir, rm, writeFiles, treeHash } = require('./helpers');

function request(port, { method = 'GET', url = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: Object.assign({ Host: `127.0.0.1:${port}` }, headers) }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* не JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

let server;
let port;
const root = tmpDir();

test.before(async () => {
  writeFiles(root, { 'catalog.json': '[]', 'settings.json': JSON.stringify({ network: false, audit: false, memoryRoot: QUIET.memoryRoot }) });
  server = await start({ port: 0, projectsRoot: root, owners: ['ALEXalesha'], skip: [], catalogFile: path.join(root, 'catalog.json'), installAllFile: null, problem: 'broken-json', ...QUIET });
  port = server.address().port;
});
test.after(() => { server.close(); rm(root); });

test('server: page, scripts and styles are served', async () => {
  const page = await request(port);
  assert.strictEqual(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.text, /ProjectScore/);
  for (const f of ['app.js', 'i18n.js', 'app.css', 'themes.css', 'theme.js', 'icon.svg']) {
    const r = await request(port, { url: `/${f}` });
    assert.strictEqual(r.status, 200, f);
  }
  // шрифт фирменной темы - как шрифт, иначе браузер его не возьмёт (nosniff)
  const font = await request(port, { url: '/fonts/onest-latin.woff2' });
  assert.strictEqual(font.status, 200);
  assert.strictEqual(font.headers['content-type'], 'font/woff2');
  assert.strictEqual((await request(port, { url: '/nope.js' })).status, 404);
  assert.strictEqual((await request(port, { url: '/..%2fpackage.json' })).status, 403);
  assert.strictEqual((await request(port, { url: '/api/nope' })).status, 404);
});

test('server: state and project list', async () => {
  const st = await request(port, { url: '/api/state' });
  assert.strictEqual(st.json.version, require('../../package.json').version);
  assert.strictEqual(st.json.problem, 'broken-json');
  const pr = await request(port, { url: '/api/projects' });
  assert.deepStrictEqual(pr.json, []);
});

test('server: score a fixture, the same as the library gives', async () => {
  const dir = path.join(FIXTURES, 'dash');
  const before = treeHash(dir);
  const r = await request(port, { method: 'POST', url: '/api/score', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: dir }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(treeHash(dir), before);
  const lib = scoreProject(dir, { ...QUIET, installAllFile: null, now: new Date(r.json.date) });
  assert.deepStrictEqual(r.json, JSON.parse(JSON.stringify(lib)));
  assert.strictEqual(r.json.overall.checkedWeight, 65);
  assert.strictEqual(r.json.sections.filter((s) => s.score === null).length, 3);
  assert.deepStrictEqual(Object.keys(r.json.extras), ['health', 'memory', 'cycle']);
  assert.ok(Array.isArray(r.json.summary.strengths) && Array.isArray(r.json.summary.weaknesses));
});

test('server: bad requests are refused', async () => {
  const json = { 'Content-Type': 'application/json' };
  assert.strictEqual((await request(port, { url: '/api/state', headers: { Host: 'evil.example' } })).status, 403);
  assert.strictEqual((await request(port, { url: '/api/score' })).status, 405);
  assert.strictEqual((await request(port, { method: 'POST', url: '/api/score', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
  assert.strictEqual((await request(port, { method: 'POST', url: '/api/score', headers: Object.assign({ Origin: 'https://evil.example' }, json), body: '{}' })).status, 403);
  assert.strictEqual((await request(port, { method: 'POST', url: '/api/score', headers: json, body: '{oops' })).status, 400);
  assert.strictEqual((await request(port, { method: 'POST', url: '/api/score', headers: json, body: '{"path":""}' })).status, 400);
  const missing = await request(port, { method: 'POST', url: '/api/score', headers: Object.assign({ Origin: `http://127.0.0.1:${port}` }, json), body: JSON.stringify({ path: path.join(root, 'none') }) });
  assert.strictEqual(missing.status, 404);
  const big = await request(port, { method: 'POST', url: '/api/score', headers: json, body: JSON.stringify({ path: 'x'.repeat(70 * 1024) }) }).catch(() => ({ status: 413 }));
  assert.strictEqual(big.status, 413);
});

test('law: any Host other than 127.0.0.1/localhost with our port is refused', async () => {
  await fc.assert(fc.asyncProperty(fc.domain(), fc.integer({ min: 1, max: 65535 }), async (host, p) => {
    if ((host === 'localhost' || host === '127.0.0.1') && p === port) return;
    const r = await request(port, { url: '/api/state', headers: { Host: `${host}:${p}` } });
    assert.strictEqual(r.status, 403);
  }), { numRuns: 40 });
});

test('law: repeated starts and stops do not leak handles', async () => {
  const handles = () => process._getActiveHandles().length;
  const before = handles();
  for (let i = 0; i < 20; i++) {
    const s = await start({ port: 0, projectsRoot: root, owners: [], skip: [] });
    await request(s.address().port, { url: '/api/state', headers: { Host: `127.0.0.1:${s.address().port}`, Connection: 'close' } });
    await new Promise((r) => s.close(r));
  }
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(handles() <= before + 1, `handles ${before} -> ${handles()}`);
});

test('server: a busy port is reported, not swallowed', async () => {
  await assert.rejects(start({ port, projectsRoot: root }));
});

function io() {
  const o = { out: '', err: '' };
  return { o, io: { out: (s) => { o.out += s; }, err: (s) => { o.err += s; } } };
}

test('cli: --json gives the report of the folder', async () => {
  const { o, io: sink } = io();
  const r = await main([path.join(FIXTURES, 'good'), '--json'], sink, { PROJECTSCORE_DATA: root });
  assert.strictEqual(r.code, 0);
  const rep = JSON.parse(o.out);
  assert.strictEqual(rep.tool, 'ProjectScore');
  assert.strictEqual(rep.sections.find((s) => s.id === 'docs').score, 100);
});

test('cli: text in Russian and English names sections, findings and checks', async () => {
  const a = io();
  await main([path.join(FIXTURES, 'version-mismatch')], a.io, { PROJECTSCORE_DATA: root });
  assert.match(a.o.out, /Оформление \(5\): 100\/100/);
  assert.match(a.o.out, /Сборка и выпуск \(10\): 70\/100/);
  assert.match(a.o.out, /\[А\] installer\/App\.iss:3/);
  assert.match(a.o.out, /Код \(20\): не проверено/);
  const b = io();
  await main([path.join(FIXTURES, 'empty'), '--lang', 'en'], b.io, { PROJECTSCORE_DATA: root });
  assert.match(b.o.out, /Docs \(5\): 55\/100/);
  assert.match(b.o.out, /\[A\] No README/);
  assert.match(b.o.out, /\? README header \(no README\)/);
});

test('cli: no arguments, help, missing folder', async () => {
  const a = io();
  assert.strictEqual((await main([], a.io)).code, 2);
  assert.match(a.o.err, /usage/);
  assert.strictEqual((await main(['--help'], io().io)).code, 0);
  const c = io();
  assert.strictEqual((await main([path.join(root, 'none')], c.io, { PROJECTSCORE_DATA: root })).code, 2);
  assert.match(c.o.err, /не папка/, 'Russian by default (review 30.10, В9)');
  const e = io();
  assert.strictEqual((await main([path.join(root, 'none'), '--lang', 'en'], e.io, { PROJECTSCORE_DATA: root })).code, 2);
  assert.match(e.o.err, /not a folder/);
  const u = io();
  assert.strictEqual((await main(['--text', root], u.io, { PROJECTSCORE_DATA: root })).code, 2, 'an unknown key is not a folder');
  assert.match(u.o.err, /неизвестный ключ: --text/);
  assert.match(u.o.err, /--look\] \[--speed\]/);
  const { render, register } = require('../../src/core/messages');
  register({ messages: { 'test.dots': { ru: { title: 't', why: 'w', fix: 'Починить: {list}.' }, en: { title: 't', why: 'w', fix: 'Fix: {list}.' } } } });
  assert.strictEqual(render('test.dots', { list: 'a, b, ...' }).ru.fix, 'Починить: a, b, ...', 'no four dots (В5)');
});

test('cli: serve starts the server on the given port', async () => {
  const a = io();
  const r = await main(['serve', '--port', '0'], a.io, { PROJECTSCORE_DATA: root });
  try {
    assert.match(a.o.out, /http:\/\/127\.0\.0\.1:\d+\//);
    const p = r.server.address().port;
    assert.strictEqual((await request(p, { url: '/api/state' })).status, 200);
  } finally { r.server.close(); }
});

test('cli: second serve on a busy port - our server is reused, a foreign one is an error', async () => {
  const a = io();
  const r = await main(['serve', '--port', String(port)], a.io, { PROJECTSCORE_DATA: root });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.server, undefined);
  assert.match(a.o.out, /already runs/);
  const foreign = http.createServer((q, s) => { s.writeHead(200); s.end('hello'); });
  await new Promise((ok) => foreign.listen(0, '127.0.0.1', ok));
  try {
    const b = io();
    const r2 = await main(['serve', '--port', String(foreign.address().port)], b.io, { PROJECTSCORE_DATA: root });
    assert.strictEqual(r2.code, 2);
    assert.match(b.o.err, /EADDRINUSE/);
  } finally { foreign.close(); }
});

test('cli: serve tells about a broken settings file', async () => {
  const d = tmpDir();
  try {
    writeFiles(d, { 'settings.json': '{broken' });
    const a = io();
    const r = await main(['serve', '--port', '0'], a.io, { PROJECTSCORE_DATA: d });
    r.server.close();
    assert.match(a.o.out, /broken-json/);
  } finally { rm(d); }
});

test('cli: arguments are parsed', () => {
  assert.deepStrictEqual(parseArgs(['x', '--json', '--lang', 'en', '--port', '5', '--open']), { _: ['x'], json: true, open: true, lang: 'en', port: 5 });
  assert.strictEqual(parseArgs(['--lang', 'de']).lang, 'ru');
});

test('report: not a folder', () => {
  assert.throws(() => scoreProject(path.join(root, 'none')), (e) => e.code === 'ENOTDIR');
});

test('server: a deep run is a job - queued, done with a report; cancel; source of a project file', async () => {
  const json = { 'Content-Type': 'application/json' };
  const dir = path.join(FIXTURES, 'good');
  const r = await request(port, { method: 'POST', url: '/api/deep', headers: json, body: JSON.stringify({ path: dir }) });
  assert.strictEqual(r.status, 202);
  let job;
  for (let i = 0; i < 100; i++) {
    job = (await request(port, { url: `/api/jobs/${r.json.id}` })).json;
    if (job.status === 'done' || job.status === 'failed') break;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.strictEqual(job.status, 'done', job.error);
  assert.strictEqual(job.result.tool, 'ProjectScore');
  assert.ok(job.steps.length >= 1);
  assert.strictEqual((await request(port, { url: '/api/jobs/j99999' })).status, 404);
  assert.strictEqual((await request(port, { method: 'POST', url: '/api/deep', headers: json, body: JSON.stringify({ path: path.join(root, 'none') }) })).status, 404);
  const c = await request(port, { method: 'POST', url: `/api/jobs/${r.json.id}/cancel`, headers: json, body: '{}' });
  assert.deepStrictEqual(c.json, { cancelled: false }, 'a finished job cannot be cancelled');
  const list = await request(port, { url: '/api/jobs' });
  assert.ok(list.json.some((j) => j.id === r.json.id && j.result === undefined));
  const src = await request(port, { url: `/api/source?path=${encodeURIComponent(dir)}&file=README.md` });
  assert.strictEqual(src.status, 200);
  assert.match(src.json.text, /^# Sample/);
  assert.strictEqual((await request(port, { url: `/api/source?path=${encodeURIComponent(dir)}&file=${encodeURIComponent('../dash/README.md')}` })).status, 403);
  assert.strictEqual((await request(port, { url: `/api/source?path=${encodeURIComponent(dir)}&file=none.md` })).status, 404);
});

test('job queue: one at a time, cancel queued and running, failures kept', async () => {
  const { createQueue } = require('../../src/server/jobs');
  const q = createQueue();
  const order = [];
  const slow = q.add('t', 'slow', ({ signal }) => new Promise((ok, no) => { order.push('slow'); signal.addEventListener('abort', () => no(new Error('aborted'))); }));
  const second = q.add('t', 'second', async () => { order.push('second'); return 2; });
  const bad = q.add('t', 'bad', async () => { throw new Error('boom'); });
  await new Promise((ok) => setTimeout(ok, 20));
  assert.deepStrictEqual(order, ['slow'], 'the second waits for the first');
  assert.strictEqual(q.cancel(slow.id), true);
  for (let i = 0; i < 50 && !q.idle(); i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.strictEqual(q.get(slow.id).status, 'cancelled');
  assert.strictEqual(q.get(second.id).status, 'done');
  assert.strictEqual(q.get(second.id).result, 2);
  assert.strictEqual(q.get(bad.id).status, 'failed');
  assert.strictEqual(q.get(bad.id).error, 'boom');
  const third = q.add('t', 'later', ({ signal }) => new Promise((ok) => signal.addEventListener('abort', ok)));
  const queued = q.add('t', 'queued', async () => 1);
  assert.strictEqual(q.cancel(queued.id), true);
  assert.strictEqual(q.get(queued.id).status, 'cancelled');
  q.cancel(third.id);
  assert.strictEqual(q.cancel('nope'), false);
});

// П-030 r2: файл страницы на миг занят (антивирус) - не 404 и не пустая страница, а повтор
test('static file: busy file is read again; missing file is not retried; busy for good - error, not "not found"', () => {
  const err = (code) => Object.assign(new Error(code), { code });
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    let n = 0;
    const read = () => { n += 1; if (n < 3) throw err(code); return Buffer.from('ok'); };
    assert.strictEqual(readFileRetry('x', read).toString(), 'ok', code);
    assert.strictEqual(n, 3, code);
  }
  let n = 0;
  assert.throws(() => readFileRetry('x', () => { n += 1; throw err('ENOENT'); }), { code: 'ENOENT' });
  assert.strictEqual(n, 1);
  n = 0;
  assert.throws(() => readFileRetry('x', () => { n += 1; throw err('EBUSY'); }), { code: 'EBUSY' });
  assert.strictEqual(n, 5);
});
