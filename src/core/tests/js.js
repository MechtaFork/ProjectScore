'use strict';
// Тесты JS / Electron / веб (этап 4). Статика: сколько тестов, пустые, вечные skip,
// законы (fast-check или свой генератор с зерном).

const TEST_FILE_RE = /(^|\/)([^/]+\.(test|spec)\.[cm]?[jt]s|test_[^/]+\.[cm]?js)$/;
const SKIP_DIR_RE = /(^|\/)(node_modules|dist|build|out|vendor|coverage)\//;

function testFiles(files) {
  return files.filter((f) => TEST_FILE_RE.test(f) && !SKIP_DIR_RE.test(f));
}

// Остаток вызова test('имя', ...) до его закрывающей скобки: start - сразу после имени,
// мы уже внутри одной «(». Скобки в строках и комментариях не считаются.
function bodyAt(text, start) {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; continue; }
    if (ch === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 1; continue; }
    if (ch === '/' && /[(,=:[!&|?{};]\s*$|^\s*$/.test(text.slice(Math.max(start, i - 20), i).split('\n').pop())) {
      // /регулярка/: до парной «/» на той же строке, с учётом [классов] и \экранов.
      let j = i + 1;
      let cls = false;
      while (j < text.length && text[j] !== '\n' && (cls || text[j] !== '/')) {
        if (text[j] === '\\') j++;
        else if (text[j] === '[') cls = true;
        else if (text[j] === ']') cls = false;
        j++;
      }
      if (text[j] === '/') { i = j; continue; }
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && !(ch !== '`' && text[j] === '\n')) { if (text[j] === '\\') j++; j++; }
      // Кавычка без пары до конца строки - это не строка (например, внутри /регулярки/).
      if (text[j] === ch) i = j;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) return text.slice(start, i); }
  }
  return text.slice(start);
}

// Проверка: assert, expect(...), page.waitForFunction (падает по тайм-ауту), expect.poll/soft(...), expectXxx(...) (свои помощники Playwright), t.ok ... (ревью 30.10, Б11).
const CHECK_RE = /\bassert\b|\bexpect\w*\s*\(|\bexpect\.(poll|soft)\s*\(|\bt\.(ok|is|deepEqual|throws|equal)|\bshould\b|\bfc\.assert\b|\bcheck\w*\(|\bverify\w*\(|throw new Error|\.waitForFunction\(/;
const HELPER_FILE_RE = /(^|\/)(tests?|spec|e2e|__tests__)\/[^/]*\.[cm]?[jt]s$|(^|\/)[^/]*(helpers?|support|utils?)[^/]*\.[cm]?[jt]s$/i;

// Тело блока { ... } после позиции from (в коде без строк и комментариев).
function blockAfter(code, from) {
  const open = code.indexOf('{', from);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') { depth--; if (depth === 0) return code.slice(open, i + 1); }
  }
  return code.slice(open);
}

// Свои функции-помощники, внутри которых есть проверка (SamePixels, Sel, expectInside ...):
// вызов такого помощника - тоже проверка. Помощник может звать другого помощника.
function checkingHelpers(codes, declRe, checkRe, bodyOf, nameGroup = 0) {
  const decls = [];
  for (const code of codes) {
    const re = new RegExp(declRe.source, declRe.flags.includes('g') ? declRe.flags : `${declRe.flags}g`);
    let m;
    while ((m = re.exec(code)) !== null) {
      const name = nameGroup ? m[nameGroup] : (m[1] || m[2]);
      if (name && !/^test/i.test(name)) decls.push({ name, body: bodyOf(code, m) });
    }
  }
  const names = new Set();
  for (let round = 0; round < 4; round++) {
    let added = false;
    for (const d of decls) {
      if (names.has(d.name)) continue;
      if (checkRe.test(d.body) || [...names].some((n) => callRe(n).test(d.body))) { names.add(d.name); added = true; }
    }
    if (!added) break;
  }
  return names;
}

function callRe(name) {
  return new RegExp(`(^|[^\\p{L}\\p{N}_$.])${name.replace(/[$]/g, '\\$')}\\s*\\(`, 'u');
}

function callsHelper(body, helpers) {
  for (const n of helpers) if (callRe(n).test(body)) return true;
  return false;
}

const JS_DECL = /\bfunction\s+([\w$]+)\s*\(|\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/g;

function staticScan(files, read) {
  const { strip } = require('../code/parse');
  const empty = [];
  const skipped = [];
  let laws = false;
  let count = 0;
  const tf = testFiles(files);
  const masked = new Map();
  for (const f of new Set([...tf, ...files.filter((f) => HELPER_FILE_RE.test(f) && !SKIP_DIR_RE.test(f))])) {
    const text = read(f);
    if (text !== null && text !== undefined) masked.set(f, { text, code: strip(text, 'js') });
  }
  const helpers = checkingHelpers([...masked.values()].map((x) => x.code), JS_DECL, CHECK_RE, (code, m) => {
    const at = m.index + m[0].length;
    // Стрелка без скобок: const same = (a, b) => assert.deepEqual(a, b); - тело до конца строки.
    if (/=>$/.test(m[0]) && !/^\s*\{/.test(code.slice(at))) { const e = code.indexOf('\n', at); return code.slice(at, e < 0 ? code.length : e); }
    return blockAfter(code, at - 1);
  });
  // Вызов test(...) ищется в коде без строк и комментариев: «test.skip('later', ...)» внутри строки - не тест (Б21).
  const re = /(^|[^\w.])(test|it)(\.skip|\.only|\.todo)?\s*\(\s*(['"`])/g;
  for (const f of tf) {
    const x = masked.get(f);
    if (!x) continue;
    const { text, code } = x;
    if (/fast-check|\bfc\.assert\b|\bseed\b\s*[:=]/.test(code) || /require\(\s*['"]fast-check['"]\)|from\s+['"]fast-check['"]/.test(text)) laws = true;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(code)) !== null) {
      count++;
      const q = m[4];
      const nameStart = m.index + m[0].length;
      const nameEnd = text.indexOf(q, nameStart);
      const line = text.slice(0, m.index + m[1].length).split('\n').length;
      const name = text.slice(nameStart, nameEnd < 0 ? nameStart : Math.min(nameEnd, nameStart + 200));
      if (m[3] === '.skip' || m[3] === '.todo') { skipped.push({ file: f, line, name }); continue; }
      const body = bodyAt(code, nameEnd < 0 ? nameStart : nameEnd + 1);
      if (!CHECK_RE.test(body) && !callsHelper(body, helpers)) empty.push({ file: f, line, name });
    }
  }
  return { empty, skipped, laws, count };
}

module.exports = { staticScan, testFiles, bodyAt, checkingHelpers, callsHelper, blockAfter, TEST_FILE_RE, CHECK_RE };
