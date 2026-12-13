'use strict';
// ProjectScore: пробник JS-файла для предложенных тестов (задание 83, без ИИ).
//
//   node probe.js <root> <file> <mode: cjs|esm|script> [--skip a,b] [--seed N]
//
// Загружает файл проекта (во временной копии): модуль CommonJS через require, ES-модуль через
// import(), скрипт страницы - в vm с пустым window. Находит функции (экспорт, глобальные функции
// и методы объектов верхнего уровня), вызывает их на граничных и случайных (с зерном) входах и
// печатает по строке JSON на функцию. Запись файлов, процессы, сеть и выход из процесса на время
// пробы запрещены: функция, которая их трогает, теста не получает.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const lit = require('./lit');

const MAX_SRC = 400;
const CALL_SLOW = 500;
const FUNC_BUDGET = 4000;
const IO_RE = /\b(document|window|navigator|localStorage|sessionStorage|fetch|XMLHttpRequest|WebSocket|indexedDB|requestAnimationFrame|setTimeout|setInterval|performance|crypto|console|process|require|import|Date\.now|new Date\b|Math\.random|alert|prompt|confirm|globalThis|this\.)\b|\bfs\.|\bawait\b|\byield\b/;

const out = process.stdout.write.bind(process.stdout);
const emit = (o) => out(`${JSON.stringify(o)}\n`);

class Blocked extends Error {}
const blocked = () => { throw new Blocked('blocked by ProjectScore probe'); };

function sandbox() {
  for (const k of ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync', 'mkdir', 'mkdirSync',
    'rename', 'renameSync', 'copyFile', 'copyFileSync', 'createWriteStream', 'truncate', 'truncateSync', 'chmod', 'chmodSync', 'symlink', 'symlinkSync', 'cp', 'cpSync']) {
    if (fs[k]) fs[k] = blocked;
  }
  if (fs.promises) for (const k of ['writeFile', 'appendFile', 'unlink', 'rm', 'rmdir', 'mkdir', 'rename', 'copyFile']) fs.promises[k] = blocked;
  const deny = new Set(['child_process', 'net', 'http', 'https', 'http2', 'dgram', 'cluster', 'worker_threads', 'tls', 'dns', 'electron', 'inspector']);
  const load = Module._load;
  Module._load = function guarded(request, ...rest) {
    if (deny.has(String(request).replace(/^node:/, ''))) return new Proxy({}, { get: () => blocked });
    return load.call(this, request, ...rest);
  };
  process.exit = blocked;
  process.chdir = blocked;
  process.kill = blocked;
  console.log = () => {};
  console.info = () => {};
  console.warn = () => {};
  console.error = () => {};
}

// Значения по виду; первое - базовое.
const VALUES = {
  int: [2, 0, 1, -1, 3, 7, 10, 100, -5, 1000003],
  float: [1.5, 0, 1, -1.5, 2.75, 100, 0.001, -0.5],
  str: ['abc', '', 'a', 'Hello World', 'Привет, мир', ' x ', '42', 'a,b;c', 'AbC-dEf_1'],
  bool: [true, false],
  list: [[1, 2, 3], [], [0], [3, -1, 2, 2], [10, 20]],
  list_str: [['a', 'b'], [], ['x'], ['b', 'a', 'b'], ['Привет', '']],
  obj: [{ a: 1 }, {}, { a: 1, b: 2 }, { x: 'y' }],
};
const HINTS = [
  [/(^|_)(n|i|j|k|count|num|number|size|idx|index|level|depth|width|height|w|h|x|y|z|row|col|year|month|day|sec|secs|seconds|ms|min|max|total|age|score|amount|qty|len|length|days|seed|bits|lives|step|steps|cols|rows|id)$/i, 'int'],
  [/[a-z0-9](Count|Index|Size|Id|Num|Width|Height|Len|Ms)$/, 'int'],   // только верблюжий хвост: items - не «ms»
  [/(^|_)(rate|ratio|factor|scale|alpha|t|dt|speed|angle|deg|rad|price|value|val|weight|percent|pct|temp|lat|lon|progress|volume)$/i, 'float'],
  [/(^|_)(s|str|text|txt|name|title|word|line|label|key|path|file|url|msg|message|prefix|suffix|sep|query|code|lang|tag|fmt|pattern|ext|email|slug|hex|color|theme|mode|type|kind)$/i, 'str'],
  [/[a-z0-9](Name|Text|Key|Path|Url|Str|Label|Title)$/, 'str'],
  [/^(is|has|use|allow|enable|with|do|show|strict|force|verbose|reverse|flag)([A-Z_]|$)/, 'bool'],
  [/(^|_)(items|values|nums|numbers|xs|ys|list|arr|array|seq|data|scores|vals|cells|grid)$/i, 'list'],
  [/[a-z0-9](List|Array|Items)$/, 'list'],
  [/(^|_)(names|words|lines|keys|tags|texts|strings|labels|parts|tokens|args)$/i, 'list_str'],
  [/(^|_)(o|obj|opts|options|config|cfg|params|attrs|settings|counts|map|dict|state|props)$/i, 'obj'],
  [/[a-z0-9](Options|Config|State)$/, 'obj'],
];

// Параметры из текста функции: [{ name, def }] или null (деструктуризация, ...rest).
function params(src) {
  let s = src.trim();
  let m = s.match(/^(?:async\s+)?(?:function\b\s*\*?\s*[\w$]*\s*)?\(([^()]*(?:\([^()]*\)[^()]*)*)\)/) || s.match(/^(?:async\s+)?(?:static\s+)?(?:get\s+|set\s+)?[\w$]+\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*\{/);
  if (!m) {
    const one = s.match(/^(?:async\s+)?([\w$]+)\s*=>/);
    if (!one) return null;
    return [{ name: one[1], def: undefined }];
  }
  const inner = m[1].trim();
  if (!inner) return [];
  if (/[{}[\]]|\.\.\./.test(inner)) return null;
  return inner.split(',').map((p) => {
    const [name, def] = p.split('=').map((x) => x.trim());
    return { name, def: def === undefined ? undefined : def };
  });
}

function kindOf(p) {
  if (p.def !== undefined) {
    if (/^(true|false)$/.test(p.def)) return 'bool';
    if (/^-?\d+$/.test(p.def)) return 'int';
    if (/^-?\d*\.\d+$/.test(p.def)) return 'float';
    if (/^(['"`]).*\1$/.test(p.def)) return 'str';
    if (/^\[/.test(p.def)) return 'list';
    if (/^\{/.test(p.def)) return 'obj';
  }
  for (const [re, k] of HINTS) if (re.test(p.name)) return k;
  return 'guess';
}

function constants(src) {
  const found = { int: [], float: [], str: [] };
  const add = (k, v) => { if (!found[k].some((x) => Object.is(x, v))) found[k].push(v); };
  const code = src.replace(/\/\/.*$/gm, '');
  for (const m of code.matchAll(/(?<![\w$.])(-?\d+(?:\.\d+)?)(?![\w.])/g)) {
    const v = Number(m[1]);
    if (!Number.isFinite(v) || Math.abs(v) > 1e9) continue;
    if (Number.isInteger(v)) { add('int', v - 1); add('int', v); add('int', v + 1); add('float', v); } else { add('float', v - 0.5); add('float', v); add('float', v + 0.5); }
  }
  for (const m of code.matchAll(/(['"])((?:\\.|(?!\1)[^\\\n]){1,40})\1/g)) {
    if (!/\\/.test(m[2])) add('str', m[2]);
  }
  return { int: found.int.slice(0, 15), float: found.float.slice(0, 15), str: found.str.slice(0, 15) };
}

function valuesOf(kind, extra) {
  const vals = VALUES[kind].slice();
  for (const v of extra[kind] || []) if (!vals.some((x) => lit.same(x, v))) vals.push(v);
  if (kind === 'list' && extra.int && extra.int.length) vals.push([...new Set(extra.int)].sort((a, b) => a - b).slice(0, 6));
  if (kind === 'list_str' && extra.str && extra.str.length) vals.push(extra.str.slice(0, 4));
  // длины на границе: число в теле часто сравнивают с length
  const sizes = (extra.int || []).filter((n) => n > 0 && n <= 40).slice(0, 6);
  const add = (v) => { if (!vals.some((x) => lit.same(x, v))) vals.push(v); };
  if (kind === 'str') sizes.forEach((n) => add('a'.repeat(n)));
  if (kind === 'list') sizes.slice(0, 4).forEach((n) => add(Array.from({ length: n }, (_, i) => i + 1)));
  return vals;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function casesFor(kinds, seed, max, extra) {
  const base = kinds.map((k) => VALUES[k][0]);
  const list = [base.slice()];
  kinds.forEach((k, i) => { for (const v of valuesOf(k, extra).slice(1)) { const a = base.slice(); a[i] = v; list.push(a); } });
  const r = rng(seed);
  for (let n = 0; n < 6; n++) list.push(kinds.map((k) => { const v = valuesOf(k, extra); return v[Math.floor(r() * v.length)]; }));
  const seen = new Set();
  return list.filter((a) => { const key = lit.src(a); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, max);
}

function call(owner, name, args) {
  const a = lit.clone(args);
  const t0 = Date.now();
  let r;
  try {
    const v = owner[name](...a);
    r = (v && typeof v.then === 'function') ? ['async', null] : ['ok', v];
  } catch (e) {
    r = e instanceof Blocked ? ['blocked', null] : ['raises', (e && e.name) || typeof e];
  }
  return [r, Date.now() - t0];
}

// Вид каждого параметра: из подсказки (имя, значение по умолчанию) или перебором - тот вид, на
// котором ответы различаются больше всего (подсказка по имени ошибается: points - и очки, и точки).
function chooseKinds(owner, name, kinds, extra) {
  const out = kinds.map((k) => (k === 'guess' ? 'int' : k));
  for (let i = 0; i < out.length; i++) {
    const cands = [...new Set([kinds[i] === 'guess' ? 'int' : kinds[i], 'int', 'float', 'str', 'list', 'bool', 'obj'])];
    let best = null;
    let bestScore = 0;
    for (const cand of cands) {
      const seen = new Map();
      let typeErrors = 0;
      const vals = valuesOf(cand, extra);
      for (const v of vals) {
        const args = out.map((k, j) => (j === i ? v : VALUES[k][0]));
        const [[st, val]] = call(owner, name, args);
        if (st === 'blocked' || st === 'async') return null;
        if (st === 'raises' && val === 'TypeError') typeErrors++;
        // считаются только ответы: вид, на котором функция падает, не «разнообразнее»;
        // ответ «вход как есть» весит половину - так функция пропускает чужой вид мимо своих веток
        if (st === 'ok') { let key = '?'; try { key = lit.src(val); } catch { /* не записать */ } seen.set(key, Math.max(seen.get(key) || 0, key === lit.src(v) ? 0.5 : 1)); }
      }
      if (typeErrors === vals.length || !seen.size) continue;
      const score = [...seen.values()].reduce((a, b) => a + b, 0) + (cand === kinds[i] ? 1 : 0);
      if (score > bestScore) { best = cand; bestScore = score; }
    }
    if (!best) return null;
    out[i] = best;
  }
  return out;
}

function probeFunction(owner, name, fn, seed) {
  const src = Function.prototype.toString.call(fn);
  if (/^class\b/.test(src) || /\[native code\]/.test(src)) return [null, 'class or native'];
  if (IO_RE.test(src)) return [null, 'input/output, time or randomness in the body'];
  const ps = params(src);
  if (ps === null) return [null, 'destructured or rest parameters'];
  const req = ps.filter((p) => p.def === undefined);
  if (!req.length) return [null, 'no parameters'];
  if (req.length > 5) return [null, 'more than 5 parameters'];
  const extra = constants(src);
  const kinds = chooseKinds(owner, name, req.map(kindOf), extra);
  if (!kinds) return [null, 'parameter type not found'];
  const cases = [];
  let spent = 0;
  let ok = 0;
  for (const args of casesFor(kinds, seed, 60, extra)) {
    const [r1, t1] = call(owner, name, args);
    if (r1[0] === 'blocked') return [null, 'writes files, starts programs or uses the network'];
    if (r1[0] === 'async') return [null, 'returns a promise'];
    const [r2, t2] = call(owner, name, args);
    spent += t1 + t2;
    if (r1[0] !== r2[0] || (r1[0] === 'ok' ? !lit.same(r1[1], r2[1]) : r1[1] !== r2[1])) return [null, 'not deterministic'];
    if (t1 > CALL_SLOW) break;
    if (!lit.plain(args)) continue;
    const a = lit.src(args);
    if (a.length > MAX_SRC) continue;
    if (r1[0] === 'ok') {
      if (!lit.plain(r1[1])) continue;
      const v = lit.src(r1[1]);
      if (v.length > MAX_SRC) continue;
      cases.push({ args: a, expect: 'ok', value: v });
      ok++;
    } else cases.push({ args: a, expect: 'raises', value: r1[1] });
    if (spent > FUNC_BUDGET) break;
  }
  if (!ok) return [null, 'no plain answers'];
  return [{ params: req.map((p) => p.name), kinds, cases, src }, null];
}

// Строки функции в файле: по её тексту.
function lines(text, src) {
  const i = text.indexOf(src);
  if (i < 0) return null;
  const start = text.slice(0, i).split('\n').length;
  return { start, end: start + src.split('\n').length - 1 };
}

// Функции объекта: собственные, не классы; плюс методы простых объектов на один уровень.
function collect(root, prefix, depth, out) {
  if (!root || (typeof root !== 'object' && typeof root !== 'function')) return;
  for (const k of Object.keys(root).sort()) {
    let v;
    try { v = root[k]; } catch { continue; }
    if (typeof v === 'function') out.push({ owner: prefix, name: k, fn: v, obj: root });
    else if (depth < 1 && v && typeof v === 'object' && !Array.isArray(v) && Object.prototype.toString.call(v) === '[object Object]'
      && (Object.getPrototypeOf(v) === null || Object.getPrototypeOf(Object.getPrototypeOf(v)) === null)) {
      collect(v, prefix ? `${prefix}.${k}` : k, depth + 1, out);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const [root, file, mode] = args;
  const skip = new Set(args.includes('--skip') ? args[args.indexOf('--skip') + 1].split(',').filter(Boolean) : []);
  const seed = args.includes('--seed') ? Number(args[args.indexOf('--seed') + 1]) : 20261213;
  const abs = path.join(root, file);
  const text = fs.readFileSync(abs, 'utf8');
  sandbox();
  const found = [];
  try {
    if (mode === 'cjs') {
      const m = require(abs);
      if (typeof m === 'function' && !/^class\b/.test(Function.prototype.toString.call(m))) found.push({ owner: '', name: '__self__', fn: m, obj: { __self__: m } });
      else collect(m, '', 0, found);
    } else if (mode === 'esm') {
      const m = await import(require('url').pathToFileURL(abs).href);
      collect(Object.assign({}, m), '', 0, found);
    } else {
      const ctx = require('./pagestub').pageWindow(vm);
      const stubbed = new Set(Object.keys(ctx));
      vm.runInContext(text, ctx, { filename: abs, timeout: 5000 });
      const g = {};
      for (const k of Object.keys(ctx)) if (!stubbed.has(k)) g[k] = ctx[k];
      for (const m of text.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm)) {
        try { const v = vm.runInContext(`typeof ${m[1]} === 'undefined' ? undefined : ${m[1]}`, ctx, { timeout: 1000 }); if (v !== undefined) g[m[1]] = v; } catch { /* нет */ }
      }
      collect(g, '', 0, found);
    }
  } catch (e) {
    emit({ file, skipped: `load failed: ${(e && e.name) || 'error'}` });
    process.stdout.write('', () => process.reallyExit(0));
    return;
  }
  for (const f of found) {
    const id = f.owner ? `${f.owner}.${f.name}` : f.name;
    if (skip.has(id)) continue;
    const src = Function.prototype.toString.call(f.fn);
    const where = lines(text, src);
    if (!where) continue;   // функция не из этого файла
    emit({ file, start_probe: id });
    const [res, why] = probeFunction(f.obj, f.name, f.fn, seed);
    if (!res) { emit({ file, function: id, dropped: why, start: where.start, end: where.end }); continue; }
    emit({ file, function: id, owner: f.owner, name: f.name, params: res.params, kinds: res.kinds, cases: res.cases, start: where.start, end: where.end });
  }
  emit({ file, done: true });
  process.stdout.write('', () => process.reallyExit(0));
}

if (require.main === module) main();
else module.exports = { params, kindOf, constants, valuesOf, casesFor, chooseKinds, probeFunction, lines, collect, call, Blocked, VALUES };
