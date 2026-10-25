'use strict';
// Где в проекте записана версия. Каждый источник: { kind, file, line, version, dir }.
//   app       - версия программы: package.json, <Version> в .csproj, pyproject.toml,
//               __version__ / VERSION в Python
//   installer - установщик: #define ...Version в .iss (Inno Setup), !define VERSION в .nsi
//   lock      - корневая версия в package-lock.json
// Значение по умолчанию внутри #ifndef того же имени (сборка передаёт /DAppVersion) -
// не второе место, а запасное: его не сравниваем.

const path = require('path');
const { readText, lines, FIXTURE_RE, VENDOR_RE } = require('./files');

const VER = '(\\d+\\.\\d+(?:\\.\\d+)?(?:[-+][0-9A-Za-z.-]+)?)';

function posixDir(f) {
  const d = path.posix.dirname(f);
  return d === '.' ? '' : d;
}

function findLine(ls, re) {
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i].match(re);
    if (m) return { line: i + 1, m };
  }
  return null;
}

function fromPackageJson(file, text) {
  let json;
  try { json = JSON.parse(text); } catch { return []; }
  if (!json || typeof json.version !== 'string') return [];
  const hit = findLine(lines(text), new RegExp(`"version"\\s*:\\s*"${VER}"`));
  return [{ kind: 'app', file, line: hit ? hit.line : 1, version: json.version }];
}

function fromLock(file, text) {
  let json;
  try { json = JSON.parse(text); } catch { return []; }
  if (!json || typeof json.version !== 'string') return [];
  const hit = findLine(lines(text), new RegExp(`"version"\\s*:\\s*"${VER}"`));
  return [{ kind: 'lock', file, line: hit ? hit.line : 1, version: json.version }];
}

function fromCsproj(file, text) {
  const hit = findLine(lines(text), new RegExp(`<(?:Version|VersionPrefix)>\\s*${VER}\\s*</`));
  return hit ? [{ kind: 'app', file, line: hit.line, version: hit.m[1] }] : [];
}

// Inno Setup и NSIS: определение версии, кроме запасного внутри #ifndef/!ifndef.
function fromInstaller(file, text) {
  const ls = lines(text);
  const guard = [];
  const out = [];
  const defRe = new RegExp(`^\\s*[#!]define\\s+(\\w*(?:Version|VERSION)\\w*)\\s+"${VER}"`, 'i');
  for (let i = 0; i < ls.length; i++) {
    const s = ls[i];
    const ifn = s.match(/^\s*[#!]ifndef\s+(\w+)/i);
    if (ifn) { guard.push(ifn[1]); continue; }
    if (/^\s*[#!]if/i.test(s)) { guard.push(null); continue; }
    if (/^\s*[#!]endif/i.test(s)) { guard.pop(); continue; }
    const m = s.match(defRe);
    if (m && !guard.includes(m[1])) out.push({ kind: 'installer', file, line: i + 1, version: m[2] });
  }
  return out.slice(0, 1);
}

function fromPyproject(file, text) {
  const ls = lines(text);
  let section = '';
  for (let i = 0; i < ls.length; i++) {
    const sec = ls[i].match(/^\s*\[([^\]]+)\]/);
    if (sec) { section = sec[1].trim(); continue; }
    if (section !== 'project' && section !== 'tool.poetry') continue;
    const m = ls[i].match(new RegExp(`^\\s*version\\s*=\\s*["']${VER}["']`));
    if (m) return [{ kind: 'app', file, line: i + 1, version: m[1], pyproject: true }];
  }
  return [];
}

function fromPython(file, text) {
  const base = path.posix.basename(file);
  const re = base === 'version.py'
    ? new RegExp(`^(?:__version__|VERSION)\\s*=\\s*["']${VER}["']`)
    : new RegExp(`^__version__\\s*=\\s*["']${VER}["']`);
  const hit = findLine(lines(text), re);
  return hit ? [{ kind: 'app', file, line: hit.line, version: hit.m[1], python: true, init: base === '__init__.py' }] : [];
}

const READERS = [
  { test: (b) => b === 'package.json', read: fromPackageJson },
  { test: (b) => b === 'package-lock.json', read: fromLock },
  { test: (b) => b.endsWith('.csproj'), read: fromCsproj },
  { test: (b) => b.endsWith('.iss') || b.endsWith('.nsi'), read: fromInstaller },
  { test: (b) => b === 'pyproject.toml', read: fromPyproject },
  { test: (b) => b === 'version.py' || b === '__init__.py', read: fromPython },
];

function isTestPath(f) {
  return /(^|\/)(tests?|__tests__|spec)\//.test(f);
}

// Вложенные копии чужих проектов: сборник PythonAiGames носит игры в games/<имя>/, у них
// свои версии - это не версии сборника (находка 25.10).
const NESTED_RE = /(^|\/)(games|vendor|vendored|third_party|external|node_modules)\//;

function versionSources(root, files) {
  const out = [];
  for (const f of files) {
    if (FIXTURE_RE.test(f) || VENDOR_RE.test(f) || NESTED_RE.test(f) || isTestPath(f)) continue;
    const b = path.posix.basename(f);
    const reader = READERS.find((r) => r.test(b));
    if (!reader) continue;
    // Версия в Python - только в корне или в пакете проекта первого уровня (pkg/version.py).
    if (reader.read === fromPython && f.replace(/^src\//, '').split('/').length > 2) continue;
    const text = readText(path.join(root, f));
    if (text === null) continue;
    for (const s of reader.read(f, text)) out.push(Object.assign(s, { dir: posixDir(f) }));
  }
  return out;
}

function commonPrefix(a, b) {
  const pa = a.split('/');
  const pb = b.split('/');
  let n = 0;
  while (n < pa.length && n < pb.length && pa[n] === pb[n]) n++;
  return n;
}

// Ближайший по папкам источник из списка (для подсказки «где второе место»).
function nearest(src, list) {
  let best = null;
  let bestN = -1;
  for (const s of list) {
    const n = commonPrefix(src.dir, s.dir);
    if (n > bestN) { best = s; bestN = n; }
  }
  return best;
}

// Пары, где версия обязана совпадать. Возвращает { pairs, problems }.
//   installer - с какой-нибудь версией программы (любой, их может быть несколько);
//   pyproject - с __version__ пакета с тем же именем;
//   lock      - с package.json из той же папки.
function compare(sources) {
  const apps = sources.filter((s) => s.kind === 'app');
  const problems = [];
  let pairs = 0;
  for (const inst of sources.filter((s) => s.kind === 'installer')) {
    if (apps.length === 0) continue;
    pairs++;
    if (!apps.some((a) => a.version === inst.version)) {
      problems.push({ rule: 'rules.version.mismatch', level: 'A', at: inst, other: nearest(inst, apps) });
    }
  }
  for (const py of apps.filter((s) => s.pyproject)) {
    const mods = apps.filter((s) => s.python && s.file.startsWith(py.dir ? `${py.dir}/` : ''));
    if (mods.length === 0) continue;
    pairs++;
    if (!mods.some((m) => m.version === py.version)) {
      problems.push({ rule: 'rules.version.pair', level: 'B', at: nearest(py, mods), other: py });
    }
  }
  for (const lock of sources.filter((s) => s.kind === 'lock')) {
    const pkg = apps.find((a) => a.dir === lock.dir && path.posix.basename(a.file) === 'package.json');
    if (!pkg) continue;
    pairs++;
    if (pkg.version !== lock.version) problems.push({ rule: 'rules.version.lock', level: 'V', at: lock, other: pkg });
  }
  return { pairs, problems };
}

// Сравнение номеров версий 1.2.10 > 1.2.9; хвост -beta меньше чистой версии.
function cmpVersion(a, b) {
  const pa = String(a).split(/[-+]/);
  const pb = String(b).split(/[-+]/);
  const na = pa[0].split('.').map(Number);
  const nb = pb[0].split('.').map(Number);
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (na[i] || 0) - (nb[i] || 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (pa.length !== pb.length) return pa.length > pb.length ? -1 : 1;
  return 0;
}

module.exports = { cmpVersion, versionSources, compare, fromInstaller, fromPyproject, fromPython, fromCsproj, fromPackageJson, fromLock };
