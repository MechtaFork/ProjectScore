'use strict';
// Что считается личным. Список НЕ записан в коде ProjectScore: он берётся при запуске
// из git config проверяемого репо (publish.privateName, publish.privatePath, user.email)
// и из папок Steam userdata (номера аккаунтов). В коде - только общие шаблоны:
// адрес домашней сети 192.168.* и путь вида X:\Drive\<имя>.

const fs = require('fs');
const path = require('path');
const { git } = require('./files');

const STEAM_BASE = 76561197960265728n;

function configValue(root, key) {
  const out = git(root, ['config', '--get', key]);
  return out === null ? '' : out.trim();
}

// Номера Steam: короткий (папка userdata) и длинный SteamID64.
function steamIds(userdataDir) {
  if (!userdataDir) return [];
  let names;
  try { names = fs.readdirSync(userdataDir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of names) {
    if (!e.isDirectory() || !/^\d{5,12}$/.test(e.name) || e.name === '0') continue;
    out.push(e.name, String(STEAM_BASE + BigInt(e.name)));
  }
  return out;
}

function defaultSteamDir(env = process.env) {
  const pf = env['ProgramFiles(x86)'] || env.ProgramFiles;
  return pf ? path.join(pf, 'Steam', 'userdata') : null;
}

// opts.steamDir - папка userdata (для тестов); opts.extra - добавить своё.
function markers(root, opts = {}) {
  const names = configValue(root, 'publish.privateName').split(/[,;]/).map((s) => s.trim()).filter((s) => s.length >= 3);
  const pathMark = configValue(root, 'publish.privatePath');
  const email = configValue(root, 'user.email');
  const emails = email && !/noreply|example\.(com|org|invalid)$/i.test(email) ? [email] : [];
  const steamDir = opts.steamDir === undefined ? defaultSteamDir(opts.env) : opts.steamDir;
  return {
    names,
    paths: pathMark ? [pathMark] : [],
    emails,
    steam: steamIds(steamDir),
  };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Шаблоны личного: { kind, re } для JS и одна строка ERE для git grep / git log -G.
const LAN_SRC = '192\\.168\\.[0-9]{1,3}\\.[0-9]{1,3}';
const DRIVE_SRC = '[A-Za-z]:[\\\\/]+Drive[\\\\/]+[A-Za-z]{2,}';

function patterns(m) {
  const out = [
    { kind: 'lan', re: new RegExp(`(^|[^0-9.])${LAN_SRC}(?![0-9])`) },
    { kind: 'drive', re: new RegExp(DRIVE_SRC, 'i') },
  ];
  for (const n of m.names) out.push({ kind: 'name', re: new RegExp(escapeRe(n), 'i') });
  for (const p of m.paths) out.push({ kind: 'path', re: new RegExp(escapeRe(p).replace(/\\\\|\//g, '[\\\\/]+'), 'i') });
  for (const e of m.emails) out.push({ kind: 'email', re: new RegExp(escapeRe(e), 'i') });
  for (const s of m.steam) out.push({ kind: 'steam', re: new RegExp(`(^|[^0-9])${s}(?![0-9])`) });
  return out;
}

function ere(m) {
  const parts = [LAN_SRC, DRIVE_SRC];
  for (const s of [...m.names, ...m.emails, ...m.steam]) parts.push(escapeRe(s));
  return parts.join('|');
}

module.exports = { markers, patterns, ere, steamIds, escapeRe, defaultSteamDir };
