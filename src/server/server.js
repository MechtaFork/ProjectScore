'use strict';
// Локальный сервер: страница из web/ и API.
//   GET  /api/state            версия, папка проектов, проблема с настройками, доступ с телефона
//   GET  /api/projects         список проектов
//   POST /api/score            {"path"} -> оценка (сохраняется в историю)
//   POST /api/deep             {"path", "parts", "confirm"} -> задача: тесты, вид, скорость
//   POST /api/gen              {"path", "confirm", "langs"} -> задача: ProjectScore сам пишет тесты (П-725)
//   GET  /api/gen/patch?job=   патч с оставленными тестами; POST /api/gen/branch {"job"} - ветка tests/score-<дата>
//   GET  /api/jobs[/id]        задачи; POST /api/jobs/<id>/cancel - отмена
//   GET  /api/history?path=    история оценок проекта
//   POST /api/rate-all         рейтинг «все мои» задачей ({full: true} - с тестами всех); GET /api/rating[?full=1] - последний
//   POST /api/export           {"path", "lang"} -> отчёт Markdown и HTML в папку отчётов
//   GET  /api/report-file      файл отчёта (только из папки отчётов)
//   POST /api/import           {"url"} -> git clone во временную папку (задача)
//   POST /api/import-zip       тело - ZIP -> распаковка во временную папку
//   POST /api/lan              {"enable"} -> доступ с телефона (только с самого ПК)
//   GET  /api/source, /api/shot  файл проекта для карты покрытия, снимок вида
// По умолчанию слушает только 127.0.0.1. Чужие сайты не могут дёргать API: Host должен быть
// нашим (защита от DNS rebinding), POST - только JSON со своей страницы (Origin). С телефона
// (по кнопке) API отвечает только с ключом из ссылки, которую показывает страница на ПК.

const fs = require('fs');
const http = require('http');
const path = require('path');
const { scoreProject } = require('../core/report');
const { listProjects } = require('../core/projects');
const { deepScore } = require('../core/deep');
const gen = require('../core/gen');
const genPatch = require('../core/gen/patch');
const { readText } = require('../core/files');
const { createQueue } = require('./jobs');
const { dataDir } = require('../core/settings');
const history = require('../core/history');
const exporter = require('../core/export');
const rating = require('../core/rating');
const importer = require('../core/importer');
const lan = require('../core/lan');
const safepath = require('../core/safepath');
const pkg = require('../../package.json');

const WEB = path.resolve(__dirname, '..', '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8', '.woff2': 'font/woff2' };
const MAX_BODY = 64 * 1024;
const MAX_ZIP = 300 * 1024 * 1024;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

function allowedHosts(port, lanHost) {
  const s = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (lanHost) s.add(`${lanHost}:${port}`);
  return s;
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

async function readBody(req) {
  return (await readRaw(req, MAX_BODY)).toString('utf8');
}

// Файл страницы на миг занят (антивирус Windows проверяет только что прочитанный файл - EBUSY/EPERM/EACCES):
// раньше это был 404, страница грузилась без theme.js и падала (1 раз из 126 в прогоне r2 13.12). Повтор до 5 раз
// через 20 мс; нет файла - сразу 404, так и не освободился - 503, а не «нет файла».
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EMFILE']);
function readFileRetry(file, read = fs.readFileSync, tries = 5) {
  for (let i = 1; ; i++) {
    try { return read(file); } catch (e) {
      if (!TRANSIENT.has(e.code) || i >= tries) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.slice(1));
  const file = path.resolve(WEB, rel);
  if (!file.startsWith(WEB + path.sep)) return send(res, 403, { error: 'forbidden' });
  let data;
  try { data = readFileRetry(file); } catch (e) {
    return e.code === 'ENOENT' || e.code === 'EISDIR' ? send(res, 404, { error: 'not found' }) : send(res, 503, { error: 'busy, try again' });
  }
  return send(res, 200, data, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

// POST - только со своей страницы.
function sameOrigin(req, res, hosts) {
  if (req.method !== 'POST') { send(res, 405, { error: 'POST only' }); return false; }
  const origin = req.headers.origin;
  if (origin && !hosts.has(origin.replace(/^https?:\/\//i, '').toLowerCase())) { send(res, 403, { error: 'bad origin' }); return false; }
  return true;
}

// POST только JSON и только со своей страницы. Возвращает тело или null (ответ уже отправлен).
async function postJson(req, res, hosts, needPath = true) {
  if (!sameOrigin(req, res, hosts)) return null;
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) { send(res, 415, { error: 'json only' }); return null; }
  let body;
  try { body = JSON.parse(await readBody(req)); } catch (e) { send(res, e.status || 400, { error: 'bad json' }); return null; }
  if (!body || typeof body !== 'object') { send(res, 400, { error: 'bad json' }); return null; }
  if (needPath && (typeof body.path !== 'string' || !body.path.trim())) { send(res, 400, { error: 'path required' }); return null; }
  return body;
}

function keyOf(req, url) {
  return req.headers['x-ps-key'] || url.searchParams.get('key') || null;
}

// state: { lan: { host, key, server }, main } - общее для сервера и обработчика.
function handler(settings, getPort, queue = createQueue(), state = { lan: null }) {
  const reports = new Map();
  const untrusted = new Set();
  const keepHistory = settings.history !== false;
  const remember = (rep) => {
    reports.set(rep.project.path.toLowerCase(), rep);
    if (keepHistory) { try { history.save(rep, settings); } catch { /* история не главное */ } }
    return rep;
  };
  // Папка, которую сервер знает: оценена в этой сессии, импортирована или есть в списке проектов.
  // Возвращает её настоящий путь или null.
  const knownRoot = (p) => {
    if (!p) return null;
    const quick = safepath.rootAllowed(p, [...reports.values()].map((r) => r.project.path).concat([...untrusted]));
    if (quick) return quick;
    let list = [];
    try { list = listProjects(settings).map((x) => x.path); } catch { list = []; }
    return safepath.rootAllowed(p, list);
  };
  return async (req, res) => {
    const lanHost = state.lan ? state.lan.host : null;
    const hosts = allowedHosts(getPort(), lanHost);
    const host = String(req.headers.host || '').toLowerCase();
    if (!hosts.has(host)) return send(res, 403, { error: 'bad host' });
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return send(res, 400, { error: 'bad url' }); }
    const fromLan = !!lanHost && host.startsWith(`${lanHost}:`);
    if (fromLan && url.pathname.startsWith('/api/') && keyOf(req, url) !== state.lan.key) return send(res, 401, { error: 'key required' });
    try {
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const l = state.lan;
        return send(res, 200, {
          version: pkg.version, projectsRoot: settings.projectsRoot, problem: settings.problem || null,
          lan: l ? { enabled: true, url: fromLan ? null : `http://${l.host}:${getPort()}/?key=${l.key}` } : { enabled: false },
          fromLan,
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/projects') return send(res, 200, listProjects(settings));
      if (url.pathname === '/api/score') {
        const body = await postJson(req, res, hosts);
        if (!body) return null;
        if (fromLan && !knownRoot(body.path.trim())) return send(res, 403, { error: 'not a known project' });
        try {
          return send(res, 200, remember(scoreProject(body.path.trim(), Object.assign({}, settings, { quick: !!body.quick }))));
        } catch (e) {
          if (e.code === 'ENOTDIR') return send(res, 404, { error: 'not a folder', path: body.path });
          throw e;
        }
      }
      // Долгий прогон - задачей в очереди; страница спрашивает её состояние.
      if (url.pathname === '/api/deep') {
        const body = await postJson(req, res, hosts);
        if (!body) return null;
        const dir = path.resolve(body.path.trim());
        if (!isDir(dir)) return send(res, 404, { error: 'not a folder', path: body.path });
        if (fromLan && !knownRoot(dir)) return send(res, 403, { error: 'not a known project' });
        // Код по ссылке или из ZIP запускается только после подтверждения кнопкой.
        if (untrusted.has(dir.toLowerCase()) && body.confirm !== true) return send(res, 409, { error: 'confirm required', untrusted: true });
        const p = body.parts && typeof body.parts === 'object' ? body.parts : {};
        const parts = { tests: p.tests !== false, flaky: !!p.flaky, probe: !!p.probe, mutants: !!p.mutants, full: !!p.full, look: !!p.look, speed: !!p.speed, deps: !!p.deps };
        const job = queue.add('deep', path.basename(dir), ({ signal, progress }) => deepScore(dir, Object.assign({}, settings, { parts, signal, onProgress: progress })).then(remember));
        return send(res, 202, { id: job.id });
      }
      // П-725: предложенные тесты - тоже задача; проект только читается, патч и ветка - по кнопке.
      if (url.pathname === '/api/gen') {
        const body = await postJson(req, res, hosts);
        if (!body) return null;
        const dir = path.resolve(body.path.trim());
        if (!isDir(dir)) return send(res, 404, { error: 'not a folder', path: body.path });
        if (fromLan && !knownRoot(dir)) return send(res, 403, { error: 'not a known project' });
        if (untrusted.has(dir.toLowerCase()) && body.confirm !== true) return send(res, 409, { error: 'confirm required', untrusted: true });
        const langs = Array.isArray(body.langs) ? body.langs.filter((x) => ['python', 'js', 'lua', 'csharp'].includes(x)) : undefined;
        const job = queue.add('gen', path.basename(dir), ({ signal, progress }) => gen.generate(dir, Object.assign({}, settings, { langs, signal, onProgress: progress })));
        return send(res, 202, { id: job.id });
      }
      const gm = url.pathname.match(/^\/api\/gen\/(patch|branch)$/);
      if (gm) {
        let id = url.searchParams.get('job');
        if (gm[1] === 'branch') {
          if (fromLan) return send(res, 403, { error: 'only from this PC' });
          const body = await postJson(req, res, hosts, false);
          if (!body) return null;
          id = body.job;
        }
        const job = queue.get(String(id || ''));
        if (!job || job.kind !== 'gen' || job.status !== 'done' || !job.result) return send(res, 404, { error: 'no such result' });
        const r = job.result;
        if (gm[1] === 'patch') {
          if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
          const name = `${String(r.project).replace(/[^\w.-]+/g, '_')}-score-tests.patch`;
          res.writeHead(200, { 'Content-Type': 'text/x-diff; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return res.end(r.patch || '');
        }
        if (!r.files.length) return send(res, 409, { error: 'no tests to commit' });
        return send(res, 200, genPatch.toBranch(r.root, r.files));
      }
      const jm = url.pathname.match(/^\/api\/jobs\/(j\d+)(\/cancel)?$/);
      if (jm) {
        const job = queue.get(jm[1]);
        if (!job) return send(res, 404, { error: 'no such job' });
        if (jm[2]) {
          const body = await postJson(req, res, hosts, false);
          if (!body) return null;
          return send(res, 200, { cancelled: queue.cancel(job.id) });
        }
        if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
        return send(res, 200, queue.view(job));
      }
      if (req.method === 'GET' && url.pathname === '/api/jobs') return send(res, 200, queue.list());
      if (req.method === 'GET' && url.pathname === '/api/history') {
        const p = String(url.searchParams.get('path') || '');
        if (!p) return send(res, 400, { error: 'path required' });
        return send(res, 200, history.load(path.resolve(p), settings));
      }
      if (url.pathname === '/api/rate-all') {
        const body = await postJson(req, res, hosts, false);
        if (!body) return null;
        const full = !!(body && body.full);          // полный прогон: тесты всех проектов (ответ Алексея 26.10)
        const job = queue.add(full ? 'rating-full' : 'rating', 'rating', ({ signal, progress }) => rating.rateAll(settings, { signal, progress, saveHistory: keepHistory, full }));
        return send(res, 202, { id: job.id });
      }
      if (req.method === 'GET' && url.pathname === '/api/rating') return send(res, 200, rating.lastRating(settings, url.searchParams.get('full') === '1') || { rows: [] });
      if (url.pathname === '/api/export') {
        const body = await postJson(req, res, hosts);
        if (!body) return null;
        const rep = reports.get(path.resolve(body.path.trim()).toLowerCase());
        if (!rep) return send(res, 404, { error: 'score the project first' });
        return send(res, 200, exporter.save(rep, Object.assign({}, settings, { lang: body.lang === 'en' ? 'en' : 'ru' })));
      }
      if (req.method === 'GET' && url.pathname === '/api/report-file') {
        const dir = path.resolve(settings.dataDir || dataDir(), 'reports');
        const file = path.resolve(String(url.searchParams.get('file') || ''));
        if (!file.startsWith(dir + path.sep) || !/\.(md|html)$/i.test(file)) return send(res, 403, { error: 'not a report' });
        let data;
        try { data = fs.readFileSync(file); } catch { return send(res, 404, { error: 'no such report' }); }
        return send(res, 200, data, file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8');
      }
      if (url.pathname === '/api/import') {
        const body = await postJson(req, res, hosts, false);
        if (!body) return null;
        if (typeof body.url !== 'string' || !importer.URL_RE.test(body.url.trim())) return send(res, 400, { error: 'bad url' });
        const job = queue.add('import', importer.nameFrom(body.url), async ({ signal, progress }) => {
          progress('import.clone');
          const dir = await importer.cloneRepo(body.url.trim(), Object.assign({}, settings, { signal }));
          untrusted.add(dir.toLowerCase());
          return { path: dir, untrusted: true };
        });
        return send(res, 202, { id: job.id });
      }
      if (url.pathname === '/api/import-zip') {
        if (!sameOrigin(req, res, hosts)) return null;
        if (!/^application\/(zip|x-zip-compressed|octet-stream)\b/i.test(String(req.headers['content-type'] || ''))) return send(res, 415, { error: 'zip only' });
        let buf;
        try { buf = await readRaw(req, MAX_ZIP); } catch (e) { return send(res, e.status || 400, { error: 'too large' }); }
        try {
          const dir = await importer.extractZip(buf, String(url.searchParams.get('name') || 'archive.zip'), settings);
          untrusted.add(dir.toLowerCase());
          return send(res, 200, { path: dir, untrusted: true });
        } catch (e) {
          return send(res, 400, { error: e.code === 'ENOTZIP' ? 'not a zip' : 'unzip failed' });
        }
      }
      // Доступ с телефона: включать и выключать можно только с самого ПК.
      if (url.pathname === '/api/lan') {
        if (fromLan) return send(res, 403, { error: 'only from the PC' });
        const body = await postJson(req, res, hosts, false);
        if (!body) return null;
        const r = body.enable ? await enableLan(settings, getPort(), state) : disableLan(settings, getPort(), state);
        return send(res, r.ok ? 200 : 500, r);
      }
      if (req.method === 'GET' && url.pathname === '/api/shot') {
        const shots = path.resolve(settings.shotsRoot || path.join(dataDir(), 'shots'));
        const file = path.resolve(String(url.searchParams.get('file') || ''));
        if (!file.startsWith(shots + path.sep) || path.extname(file).toLowerCase() !== '.png') return send(res, 403, { error: 'not a shot' });
        let data;
        try { data = fs.readFileSync(file); } catch { return send(res, 404, { error: 'no such shot' }); }
        return send(res, 200, data, 'image/png');
      }
      // Файл для карты покрытия: корень - только оценённый в этой сессии проект, проект из списка
      // или временная папка импорта; файл - только внутри него по настоящим путям (ревью 30.10, Б16).
      if (req.method === 'GET' && url.pathname === '/api/source') {
        const root = knownRoot(String(url.searchParams.get('path') || ''));
        if (!root) return send(res, 403, { error: 'not a known project' });
        const rel = String(url.searchParams.get('file') || '');
        const file = safepath.fileInside(root, rel);
        if (!file) {
          const plain = path.resolve(root, rel);
          return send(res, rel && safepath.within(plain, root) && !fs.existsSync(plain) ? 404 : 403, { error: 'outside the project' });
        }
        const text = readText(file, 1024 * 1024);
        if (text === null) return send(res, 404, { error: 'no such text file' });
        return send(res, 200, { file: path.relative(root, file).replace(/\\/g, '/'), text });
      }
      if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      return send(res, 500, { error: String(e && e.message ? e.message : e) });
    }
  };
}

// Включить доступ с телефона: правило брандмауэра (Windows спросит права администратора) и
// второй слушатель на адресе ПК в домашней сети. settings.lanRun - подделка в тестах.
async function enableLan(settings, port, state) {
  if (state.lan) return { ok: true, url: `http://${state.lan.host}:${port}/?key=${state.lan.key}` };
  const host = settings.lanHost || lan.lanAddress();
  if (!host) return { ok: false, error: 'no home network address' };
  const fw = lan.firewall('open', port, { run: settings.lanRun });
  if (!fw.ok) return { ok: false, error: 'firewall rule was not added', code: fw.code };
  const key = lan.newKey();
  const server = await new Promise((resolve) => {
    const s = http.createServer();
    s.on('request', (req, res) => state.main.emit('request', req, res));
    s.once('error', (e) => resolve({ error: e }));
    s.listen(port, host, () => resolve(s));
  });
  if (server.error) { lan.firewall('close', port, { run: settings.lanRun }); return { ok: false, error: String(server.error.code || server.error.message) }; }
  state.lan = { host, key, server };
  return { ok: true, url: `http://${host}:${port}/?key=${key}` };
}

function disableLan(settings, port, state) {
  const fw = lan.firewall('close', port, { run: settings.lanRun });
  if (state.lan) { state.lan.server.close(); state.lan = null; }
  return { ok: fw.ok, closed: true };
}

// settings: из core/settings (+ problem). Возвращает запущенный http.Server.
function start(settings) {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    const state = { lan: null, main: server };
    server.on('request', handler(settings, () => server.address().port, createQueue(), state));
    server.on('close', () => { if (state.lan) { state.lan.server.close(); state.lan = null; } });
    server.once('error', reject);
    server.listen(settings.port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { start, handler, allowedHosts, readFileRetry };
