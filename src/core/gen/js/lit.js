'use strict';
// Значения JS, которые можно записать в тест исходным текстом и прочитать обратно тем же:
// undefined, null, логические, числа (и -0, NaN, ±Infinity), строки, массивы и простые объекты.

function plain(v, depth = 0) {
  if (depth > 6) return false;
  if (v === undefined || v === null) return true;
  const t = typeof v;
  if (t === 'boolean' || t === 'number' || t === 'string') return true;
  // Массивы и объекты из vm (скрипт страницы) - из другого мира: прототипы сравниваем по виду.
  if (Array.isArray(v)) return Object.keys(v).length === v.length && v.every((x) => plain(x, depth + 1));
  if (t === 'object') {
    const p = Object.getPrototypeOf(v);
    if (p !== null && (Object.getPrototypeOf(p) !== null || Object.prototype.toString.call(v) !== '[object Object]')) return false;
    return Object.keys(v).every((k) => plain(v[k], depth + 1));
  }
  return false;
}

function num(n) {
  if (Object.is(n, -0)) return '-0';
  if (Number.isNaN(n)) return 'NaN';
  if (n === Infinity) return 'Infinity';
  if (n === -Infinity) return '-Infinity';
  return String(n);
}

// Исходный текст значения (ключи - в порядке вставки, как их видит deepStrictEqual).
function src(v) {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return num(v);
  if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(src).join(', ')}]`;
  const keys = Object.keys(v);
  if (!keys.length) return '{}';
  return `{ ${keys.map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${src(v[k])}`).join(', ')} }`;
}

function same(a, b) {
  try { return src(a) === src(b); } catch { return false; }
}

function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = clone(v[k]); return o; }
  return v;
}

module.exports = { plain, src, same, clone, num };
