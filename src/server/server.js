'use strict';
// Локальный сервер: страница из web/ и API.
//   GET  /api/state      версия, папка проектов, проблема с настройками
//   GET  /api/projects   список проектов
//   POST /api/score      {"path": "..."} -> оценка
// Слушает только 127.0.0.1. Чужие сайты в браузере не могут дёргать API: заголовок Host
// должен быть нашим (защита от DNS rebinding), POST - только JSON и только со своей
// страницы (Origin), а JSON-запрос с чужого сайта браузер без разрешения не отправит.

const fs = require('fs');
const http = require('http');
const path = require('path');
const { scoreProject } = require('../core/report');
const { listProjects } = require('../core/projects');
const { deepScore } = require('../core/deep');
const { readText } = require('../core/files');
const { createQueue } = require('./jobs');
const { dataDir } = require('../core/settings');
const pkg = require('../../package.json');

const WEB = path.resolve(__dirname, '..', '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const MAX_BODY = 64 * 1024;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

function allowedHosts(port) {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.slice(1));
  const file = path.resolve(WEB, rel);
  if (!file.startsWith(WEB + path.sep)) return send(res, 403, { error: 'forbidden' });
  let data;
  try { data = fs.readFileSync(file); } catch { return send(res, 404, { error: 'not found' }); }
  return send(res, 200, data, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

// POST только JSON и только со своей страницы. Возвращает тело или null (ответ уже отправлен).
async function postJson(req, res, hosts, needPath = true) {
  if (req.method !== 'POST') { send(res, 405, { error: 'POST only' }); return null; }
  const origin = req.headers.origin;
  if (origin && !hosts.has(origin.replace(/^https?:\/\//i, '').toLowerCase())) { send(res, 403, { error: 'bad origin' }); return null; }
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) { send(res, 415, { error: 'json only' }); return null; }
  let body;
  try { body = JSON.parse(await readBody(req)); } catch (e) { send(res, e.status || 400, { error: 'bad json' }); return null; }
  if (!body || typeof body !== 'object') { send(res, 400, { error: 'bad json' }); return null; }
  if (needPath && (typeof body.path !== 'string' || !body.path.trim())) { send(res, 400, { error: 'path required' }); return null; }
  return body;
}

function handler(settings, getPort, queue = createQueue()) {
  return async (req, res) => {
    const hosts = allowedHosts(getPort());
    if (!hosts.has(String(req.headers.host || '').toLowerCase())) return send(res, 403, { error: 'bad host' });
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return send(res, 400, { error: 'bad url' }); }
    try {
      if (req.method === 'GET' && url.pathname === '/api/state') {
        return send(res, 200, { version: pkg.version, projectsRoot: settings.projectsRoot, problem: settings.problem || null });
      }
      if (req.method === 'GET' && url.pathname === '/api/projects') {
        return send(res, 200, listProjects(settings));
      }
      if (url.pathname === '/api/score') {
        const body = await postJson(req, res, hosts);
        if (!body) return null;
        try {
          return send(res, 200, scoreProject(body.path.trim(), Object.assign({}, settings, { quick: !!body.quick })));
        } catch (e) {
          if (e.code === 'ENOTDIR') return send(res, 404, { error: 'not a folder', path: body.path });
          throw e;
        }
      }
      // Долгий прогон (тесты проекта) - задачей в очереди; страница спрашивает её состояние.
      if (url.pathname === '/api/deep') {
        const body = await postJson(req, res, hosts);
        if (!body) return null;
        const dir = path.resolve(body.path.trim());
        if (!isDir(dir)) return send(res, 404, { error: 'not a folder', path: body.path });
        const p = body.parts && typeof body.parts === 'object' ? body.parts : {};
        const parts = { tests: p.tests !== false, flaky: !!p.flaky, probe: !!p.probe, mutants: !!p.mutants, full: !!p.full, look: !!p.look, speed: !!p.speed };
        const job = queue.add('deep', path.basename(dir), ({ signal, progress }) => deepScore(dir, Object.assign({}, settings, { parts, signal, onProgress: progress })));
        return send(res, 202, { id: job.id });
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
      // Снимок вида из папки снимков ProjectScore (не из проекта и не откуда угодно).
      if (req.method === 'GET' && url.pathname === '/api/shot') {
        const shots = path.resolve(settings.shotsRoot || path.join(dataDir(), 'shots'));
        const file = path.resolve(String(url.searchParams.get('file') || ''));
        if (!file.startsWith(shots + path.sep) || path.extname(file).toLowerCase() !== '.png') return send(res, 403, { error: 'not a shot' });
        let data;
        try { data = fs.readFileSync(file); } catch { return send(res, 404, { error: 'no such shot' }); }
        return send(res, 200, data, 'image/png');
      }
      if (req.method === 'GET' && url.pathname === '/api/jobs') return send(res, 200, queue.list());
      // Текст файла проекта для карты покрытия: только внутри папки проекта, до 1 МБ.
      if (req.method === 'GET' && url.pathname === '/api/source') {
        const root = path.resolve(String(url.searchParams.get('path') || ''));
        const file = path.resolve(root, String(url.searchParams.get('file') || ''));
        if (!isDir(root) || !file.startsWith(root + path.sep)) return send(res, 403, { error: 'outside the project' });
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

// settings: из core/settings (+ problem). Возвращает запущенный http.Server.
function start(settings) {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.on('request', handler(settings, () => server.address().port));
    server.once('error', reject);
    server.listen(settings.port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { start, handler, allowedHosts };
