'use strict';
// Файл внутри корня проекта - без выхода через «..», абсолютные пути, другой диск, UNC,
// символьные ссылки и junction (ревью 30.10, Б16: /api/source отдавал любой файл диска).
// Сравниваем НАСТОЯЩИЕ пути (realpath) корня и файла, без учёта регистра на Windows.

const fs = require('fs');
const path = require('path');

const CI = process.platform === 'win32';

function real(p) {
  try { return fs.realpathSync.native(p); } catch { return null; }
}

function norm(p) {
  return CI ? p.toLowerCase() : p;
}

// a лежит внутри b (или совпадает с ним, если allowSame).
function within(a, b, allowSame = false) {
  const A = norm(a);
  const B = norm(b.endsWith(path.sep) ? b.slice(0, -1) : b);
  return (allowSame && A === B) || A.startsWith(B + path.sep);
}

// Настоящий путь файла rel внутри корня root или null. Корень - существующая папка.
function fileInside(root, rel) {
  if (typeof root !== 'string' || typeof rel !== 'string' || !root || !rel) return null;
  if (rel.includes('\0') || root.includes('\0')) return null;
  if (path.isAbsolute(rel) || /^[a-z]:/i.test(rel) || /^[\\/]{2}/.test(rel)) return null;
  const realRoot = real(path.resolve(root));
  if (!realRoot) return null;
  if (!fs.statSync(realRoot).isDirectory()) return null;
  const joined = path.resolve(realRoot, rel);
  if (!within(joined, realRoot)) return null;
  const realFile = real(joined);
  if (!realFile || !within(realFile, realRoot)) return null;
  return realFile;
}

// Корень разрешён: его настоящий путь совпадает с одним из разрешённых (тоже по настоящим путям).
function rootAllowed(root, allowed) {
  if (typeof root !== 'string' || !root || root.includes('\0')) return null;
  const r = real(path.resolve(root));
  if (!r) return null;
  for (const a of allowed) {
    const ra = real(path.resolve(a));
    if (ra && norm(ra) === norm(r)) return r;
  }
  return null;
}

module.exports = { fileInside, rootAllowed, within };
