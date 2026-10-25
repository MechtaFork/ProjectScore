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

function staticScan(files, read) {
  const empty = [];
  const skipped = [];
  let laws = false;
  let count = 0;
  const re = /(^|[^\w.])(test|it)(\.skip|\.only|\.todo)?\s*\(\s*(['"`])((?:(?!\4).){0,200})\4/g;
  for (const f of testFiles(files)) {
    const text = read(f);
    if (text === null) continue;
    if (/fast-check|\bfc\.assert\b|\bseed\b\s*[:=]/.test(text)) laws = true;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      count++;
      const line = text.slice(0, m.index + m[1].length).split('\n').length;
      const name = m[5];
      if (m[3] === '.skip' || m[3] === '.todo') { skipped.push({ file: f, line, name }); continue; }
      const body = bodyAt(text, m.index + m[0].length);
      if (!/\bassert\b|\bexpect\s*\(|\bassert\.|\bt\.(ok|is|deepEqual|throws|equal)|\bshould\b|\bfc\.assert\b|\bcheck\w*\(|\bverify\w*\(|throw new Error/.test(body)) {
        empty.push({ file: f, line, name });
      }
    }
  }
  return { empty, skipped, laws, count };
}

module.exports = { staticScan, testFiles, bodyAt, TEST_FILE_RE };
