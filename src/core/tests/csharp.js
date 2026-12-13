'use strict';
// Тесты C# (этап 4). Статика: [Fact]/[Theory]/[Test]/[TestMethod], пустые, вечные Skip,
// законы (FsCheck или свой Random с зерном). Имена методов - и кириллицей (ревью 30.10, Б11);
// проверка в своём помощнике (SamePixels, Sel ...) - тоже проверка.

const { checkingHelpers, callsHelper } = require('./js');

const TEST_ATTR_RE = /^\s*\[(Fact|Theory|Test|TestMethod|TestCase)\b([^\]]*)\]/;
const CHECK_RE = /\bAssert\.|\.Should\(|\bShould\w*\(|Assert\w*\(|\bVerify\w*\(|\bCheck\w*\(|throw\s/;
const NAME = '[\\p{L}\\p{N}_]+';
// Объявление метода: модификаторы, тип, имя, «(» - тело в фигурных скобках дальше.
const DECL_RE = new RegExp(`^[ \\t]*(?:(?:public|private|protected|internal|static|async|override|virtual|unsafe)\\s+)+[\\w<>\\[\\],.? ]+?\\s+(${NAME})\\s*(?:<[^>]*>)?\\s*\\(`, 'gmu');

function testFiles(files) {
  return files.filter((f) => f.endsWith('.cs') && /(^|\/)[^/]*tests?[^/]*\//i.test(f) && !/(^|\/)(bin|obj)\//.test(f));
}

// Код без строк и комментариев (скобки в них не считаются).
function codeOf(line) {
  return line.replace(/@?"(?:[^"\\]|\\.|"")*"/g, '""').replace(/'(?:[^'\\]|\\.)'/g, "''").replace(/\/\/.*$/, '');
}

// Тело метода, начиная со строки j: до парной «}» или до «;» у метода-стрелки.
function bodyLines(lines, j) {
  let depth = 0;
  let started = false;
  const body = [];
  for (let k = j; k < lines.length; k++) {
    body.push(lines[k]);
    for (const ch of codeOf(lines[k])) {
      if (ch === '{') { depth++; started = true; } else if (ch === '}') depth--;
    }
    if (started && depth <= 0) break;
    if (!started && /=>/.test(lines[k]) && /;\s*$/.test(lines[k])) break;
  }
  return body.join('\n');
}

function staticScan(files, read) {
  const empty = [];
  const skipped = [];
  let laws = false;
  let count = 0;
  const texts = new Map();
  for (const f of testFiles(files)) {
    const text = read(f);
    if (text !== null && text !== undefined) texts.set(f, text);
  }
  const helpers = checkingHelpers([...texts.values()], DECL_RE, CHECK_RE, (code, m) => {
    const lines = code.split(/\r?\n/);
    const at = code.slice(0, m.index + m[0].match(/^\s*/)[0].length).split('\n').length - 1;
    return bodyLines(lines, at);
  });
  for (const [f, text] of texts) {
    if (/FsCheck|new Random\(\s*\d+\s*\)|\bseed\b/i.test(text)) laws = true;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const a = lines[i].match(TEST_ATTR_RE);
      if (!a) continue;
      count++;
      let j = i + 1;
      while (j < lines.length && /^\s*(\[|\/\/)/.test(lines[j])) j++;
      const sig = (lines[j] || '').match(new RegExp(`(${NAME})\\s*\\(`, 'u'));
      const name = sig ? sig[1] : '?';
      if (/Skip\s*=/.test(a[2]) || lines.slice(i, j).some((s) => /\[Ignore\b/.test(s))) { skipped.push({ file: f, line: i + 1, name }); continue; }
      const body = bodyLines(lines, j);
      if (!CHECK_RE.test(body) && !callsHelper(body.split('\n').slice(1).join('\n') || body, helpers)) empty.push({ file: f, line: i + 1, name });
    }
  }
  return { empty, skipped, laws, count };
}

module.exports = { staticScan, testFiles };
