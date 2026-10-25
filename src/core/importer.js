'use strict';
// Ввод ссылкой на репозиторий и ZIP-архивом (этап 9). Код попадает во временную папку;
// оценка читает его как обычно, а запуск его тестов - только после подтверждения кнопкой
// (сервер помнит такие папки как «чужие»).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runAsync } = require('./run');

const URL_RE = /^(https?:\/\/[^\s'"]+?|git@[\w.-]+:[\w./-]+?)(\.git)?\/?$/i;

function importRoot(opts = {}) {
  const dir = opts.importsDir || path.join(os.tmpdir(), 'projectscore-imports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function nameFrom(s) {
  const m = String(s).replace(/\.git\/?$/i, '').replace(/\/+$/, '').match(/([\w.-]+)$/);
  return (m ? m[1] : 'project').replace(/^\.+/, '').slice(0, 60) || 'project';
}

// git clone --depth 1 во временную папку. Только http(s) и ssh; file:// и ext:: запрещены.
async function cloneRepo(url, opts = {}) {
  const u = String(url || '').trim();
  if (!URL_RE.test(u) || /^-/.test(u)) { const e = new Error('bad url'); e.code = 'EBADURL'; throw e; }
  const dir = fs.mkdtempSync(path.join(importRoot(opts), `${nameFrom(u)}-`));
  const target = path.join(dir, nameFrom(u));
  const run = opts.runAsync || runAsync;
  const r = await run('git', ['-c', 'protocol.file.allow=never', '-c', 'protocol.ext.allow=never', '-c', `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`, 'clone', '--depth', '1', '--no-tags', '--', u, target], {
    timeout: opts.timeout || 10 * 60000, signal: opts.signal, env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0' }),
  });
  if (r.code !== 0 || !fs.existsSync(target)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* временная */ }
    const e = new Error(`git clone failed: ${String(r.stderr || r.error || '').trim().split(/\r?\n/).pop() || r.code}`);
    e.code = 'ECLONE';
    throw e;
  }
  return target;
}

// Все файлы распакованного архива лежат внутри папки (защита от ../ в именах).
function insideAll(dir) {
  const root = path.resolve(dir);
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.resolve(d, e.name);
      if (!p.startsWith(root + path.sep)) return false;
      if (e.isSymbolicLink()) return false;
      if (e.isDirectory() && !walk(p)) return false;
    }
    return true;
  };
  return walk(root);
}

// tar Windows (bsdtar из System32): в Git Bash первым стоит другой tar, он путает «C:» с адресом.
function tarExe() {
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return process.platform === 'win32' && fs.existsSync(sys) ? sys : 'tar';
}

// ZIP (буфер) -> временная папка; tar Windows (bsdtar) не пишет абсолютные пути и «..».
// Если в архиве одна папка верхнего уровня - проектом считается она.
async function extractZip(buffer, name, opts = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) { const e = new Error('not a zip'); e.code = 'ENOTZIP'; throw e; }
  const dir = fs.mkdtempSync(path.join(importRoot(opts), `${nameFrom(name || 'archive').replace(/\.zip$/i, '')}-`));
  const zip = path.join(dir, 'upload.zip');
  fs.writeFileSync(zip, buffer);
  const out = path.join(dir, 'project');
  fs.mkdirSync(out);
  const run = opts.runAsync || runAsync;
  const r = await run(tarExe(), ['-xf', zip, '-C', out], { timeout: opts.timeout || 5 * 60000 });
  fs.unlinkSync(zip);
  if (r.code !== 0 || !insideAll(out)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* временная */ }
    const e = new Error('unzip failed'); e.code = 'EUNZIP'; throw e;
  }
  const top = fs.readdirSync(out, { withFileTypes: true });
  if (top.length === 1 && top[0].isDirectory()) return path.join(out, top[0].name);
  return out;
}

module.exports = { tarExe, cloneRepo, extractZip, insideAll, importRoot, nameFrom, URL_RE };
