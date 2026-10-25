'use strict';
// Снимки страниц проекта без экрана (этап 7): свой маленький сервер файлов проекта (только
// чтение) на 127.0.0.1, headless Chromium из Playwright самого ProjectScore, 3 размера x
// светлая и тёмная схема. Захват мыши заглушён до загрузки страницы, окна не открываются.
// Снимки - в папку данных ProjectScore, не в проект.

const fs = require('fs');
const http = require('http');
const path = require('path');
const { pageLaws } = require('./laws');

const SIZES = [{ width: 360, height: 740, mobile: true }, { width: 1280, height: 800 }, { width: 1920, height: 1080 }];
const SCHEMES = ['light', 'dark'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.txt': 'text/plain; charset=utf-8' };

// Страницы проекта: index.html в корне и в типичных папках, не больше трёх.
function entryPages(files) {
  const prefer = ['index.html', 'web/index.html', 'src/index.html', 'src/renderer/index.html', 'public/index.html', 'app/index.html', 'docs/index.html'];
  const found = prefer.filter((f) => files.includes(f));
  if (found.length) return found.slice(0, 3);
  return files.filter((f) => /(^|\/)[^/]+\.html?$/i.test(f) && !/(^|\/)(tests?|fixtures|node_modules|vendor|dist|build|coverage)\//.test(f) && f.split('/').length <= 2).slice(0, 3);
}

// Сервер файлов проекта только для чтения; путь за пределы папки - 403.
function serve(root) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let rel;
      try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch { res.writeHead(400); res.end(); return; }
      const file = path.resolve(root, `.${rel}`);
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function slug(s) {
  return String(s).replace(/[^\w.-]+/g, '_').slice(0, 80);
}

// opts: { files, shotsDir, signal, onProgress, browser (для тестов), sizes, schemes }
async function analyze(root, opts = {}) {
  const pages = entryPages(opts.files || []);
  const result = { kind: 'web', found: pages.length > 0, pages, shots: [], problems: [], errors: [], notes: [] };
  if (!result.found) return result;
  let chromium;
  try { ({ chromium } = require('@playwright/test')); } catch { result.notes.push('no-playwright'); return result; }
  const server = await serve(path.resolve(root));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser = opts.browser || null;
  const own = !browser;
  try {
    if (own) browser = await chromium.launch({ headless: true, args: ['--window-position=-20000,-20000', '--mute-audio'] });
    const shotsDir = opts.shotsDir || null;
    if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
    for (const p of pages) {
      for (const size of opts.sizes || SIZES) {
        for (const scheme of opts.schemes || SCHEMES) {
          if (opts.signal && opts.signal.aborted) { result.notes.push('cancelled'); return result; }
          if (opts.onProgress) opts.onProgress('look.page', { page: p, size: size.width, scheme });
          const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: scheme, reducedMotion: 'reduce', isMobile: !!size.mobile, hasTouch: !!size.mobile });
          try {
            await ctx.addInitScript(() => {
              Element.prototype.requestPointerLock = function () { return Promise.resolve(); };
              document.exitPointerLock = function () {};
              window.open = function () { return null; };
              window.alert = function () {};
              window.confirm = function () { return false; };
              window.prompt = function () { return null; };
            });
            const page = await ctx.newPage();
            page.on('pageerror', (e) => result.errors.push({ page: p, text: String(e.message || e).slice(0, 200) }));
            page.on('console', (m) => { if (m.type() === 'error') result.errors.push({ page: p, text: m.text().slice(0, 200) }); });
            await page.goto(`${base}/${p}`, { waitUntil: 'load', timeout: 30000 }).catch((e) => result.errors.push({ page: p, text: `load: ${String(e.message || e).slice(0, 160)}` }));
            await page.waitForTimeout(opts.settleMs === undefined ? 700 : opts.settleMs);
            const probs = await page.evaluate(pageLaws, { mobile: !!size.mobile, width: size.width });
            for (const pr of probs) result.problems.push(Object.assign({ page: p, size: size.width, scheme }, pr));
            if (shotsDir) {
              const file = path.join(shotsDir, `${slug(p)}-${size.width}-${scheme}.png`);
              await page.screenshot({ path: file, fullPage: false });
              result.shots.push({ page: p, size: size.width, scheme, file });
            }
          } finally {
            await ctx.close();
          }
        }
      }
    }
    result.ran = true;
    return result;
  } finally {
    if (own && browser) await browser.close();
    server.close();
  }
}

module.exports = { analyze, entryPages, serve, SIZES };
