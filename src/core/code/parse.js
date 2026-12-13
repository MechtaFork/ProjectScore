'use strict';
// Свой разбор кода для раздела «Код» (этап 6): Python, JS/TS, C#, Lua.
// Решение: без radon/eslint/новых тяжёлых зависимостей - у проектов Алексея четыре языка,
// а такие инструменты есть не у всех и не везде установлены. Нам нужно немного: убрать
// комментарии и строки, найти функции, посчитать ветвления (цикломатическая сложность) и
// токены для поиска повторов. Точность «как у линтера» не нужна: важны порядок величин и
// самые сложные места. Линтеры (ruff и др.) запускаются отдельно, если установлены.

const LANGS = {
  '.py': 'python', '.pyw': 'python',
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'js', '.ts': 'js', '.tsx': 'js',
  '.cs': 'csharp',
  '.lua': 'lua',
};

// Может ли здесь начаться /регулярка/ (а не деление): перед ней знак, скобка или слово-оператор.
const REGEX_AFTER_WORD = /\b(return|typeof|instanceof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;
function regexAllowed(out) {
  let tail = '';
  for (let k = out.length - 1; k >= 0 && tail.length < 24; k--) {
    tail = out[k] + tail;
    if (/\S/.test(out[k])) break;
  }
  const t = tail.replace(/\s+$/, '');
  if (t === '') return true;
  const last = t[t.length - 1];
  if (/[(,=:[!&|?{};+\-*%<>~^]/.test(last)) return true;
  return REGEX_AFTER_WORD.test(t);
}

// Комментарии и строки заменяются пробелами (переводы строк остаются - номера строк целы).
function strip(text, lang) {
  const out = [];
  const n = text.length;
  let i = 0;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < n) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (lang === 'python') {
      if (c === '#') { const e = text.indexOf('\n', i); const j = e < 0 ? n : e; out.push(blank(text.slice(i, j))); i = j; continue; }
      const tq = text.slice(i, i + 3);
      if (tq === '"""' || tq === "'''") { const e = text.indexOf(tq, i + 3); const j = e < 0 ? n : e + 3; out.push(`""${blank(text.slice(i + 2, j - 2))}""`); i = j; continue; }
    } else if (lang === 'lua') {
      if (two === '--') {
        const lb = text.slice(i + 2).match(/^\[(=*)\[/);
        if (lb) { const close = `]${lb[1]}]`; const e = text.indexOf(close, i); const j = e < 0 ? n : e + close.length; out.push(blank(text.slice(i, j))); i = j; continue; }
        const e = text.indexOf('\n', i); const j = e < 0 ? n : e; out.push(blank(text.slice(i, j))); i = j; continue;
      }
      const lb = text.slice(i).match(/^\[(=*)\[/);
      if (lb) { const close = `]${lb[1]}]`; const e = text.indexOf(close, i + 2); const j = e < 0 ? n : e + close.length; out.push(`""${blank(text.slice(i + 2, j))}`); i = j; continue; }
    } else {
      if (two === '//') { const e = text.indexOf('\n', i); const j = e < 0 ? n : e; out.push(blank(text.slice(i, j))); i = j; continue; }
      if (two === '/*') { const e = text.indexOf('*/', i + 2); const j = e < 0 ? n : e + 2; out.push(blank(text.slice(i, j))); i = j; continue; }
      if (lang === 'csharp' && (two === '@"' || two === '$@' || two === '@$')) {
        const start = text.indexOf('"', i) + 1;
        let j = start;
        while (j < n && !(text[j] === '"' && text[j + 1] !== '"')) j += text[j] === '"' ? 2 : 1;
        out.push(`""${blank(text.slice(i + 2, j + 1))}`);
        i = j + 1;
        continue;
      }
    }
    // JS: литерал /регулярки/ - внутри нет строк и ветвлений (ревью 30.10, Б21: обратная кавычка в
    // /`[^`]*`/ открывала «шаблонную строку» и стирала полфайла, «?» считался ветвлением).
    if (lang === 'js' && c === '/' && regexAllowed(out)) {
      let j = i + 1;
      let cls = false;
      while (j < n && text[j] !== '\n' && (cls || text[j] !== '/')) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === '[') cls = true;
        else if (text[j] === ']') cls = false;
        j++;
      }
      if (j < n && text[j] === '/' && j > i + 1) {
        let k = j + 1;
        while (k < n && /[a-z]/i.test(text[k])) k++;
        out.push(`/${blank(text.slice(i + 1, j))}/${text.slice(j + 1, k)}`);
        i = k;
        continue;
      }
    }
    if (c === '"' || c === "'" || (c === '`' && lang === 'js')) {
      let j = i + 1;
      while (j < n && text[j] !== c && (c === '`' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
      out.push(`${c}${blank(text.slice(i + 1, j))}${text[j] === c ? c : ''}`);
      i = text[j] === c ? j + 1 : j;
      continue;
    }
    out.push(c);
    i++;
  }
  return out.join('');
}

const DECISIONS = {
  python: /\b(if|elif|for|while|except|and|or|case)\b/g,
  js: /\b(if|for|while|case|catch)\b|&&|\|\||\?\?|\?(?![.?:])/g,
  csharp: /\b(if|for|foreach|while|case|catch)\b|&&|\|\||\?\?|\?(?![.?\[:])/g,
  lua: /\b(if|elseif|for|while|repeat|and|or)\b/g,
};

function complexityOf(code, lang) {
  return 1 + ((code.match(DECISIONS[lang]) || []).length);
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

// Конец блока в фигурных скобках, начиная с открывающей.
function braceEnd(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return code.length - 1;
}

function pythonFunctions(code) {
  const lines = code.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/);
    if (!m) continue;
    const indent = m[1].length;
    let end = i;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '') continue;
      if (lines[j].match(/^(\s*)/)[1].length <= indent && !/^\s*[)\]}]/.test(lines[j])) break;
      end = j;
    }
    const s0 = lines.slice(0, i).reduce((a, l) => a + l.length + 1, 0);
    const e0 = s0 + lines.slice(i, end + 1).reduce((a, l) => a + l.length + 1, 0);
    out.push({ name: m[2], line: i + 1, end: end + 1, s: s0, e: e0 });
  }
  return out;
}

const JS_FUNC = /(?:\bfunction\s*\*?\s*(\w+)?\s*\([^)]*\)\s*\{)|(?:(?<![.$\w])(\w+)\s*[:=]\s*(?:async\s*)?(?:function\b[^{]*|\([^)]*\)\s*=>\s*|\w+\s*=>\s*)\{)|(?:^\s*(?:async\s+|static\s+|get\s+|set\s+)*(\w+)\s*\([^)]*\)\s*\{)/gm;
const CS_FUNC = /(?:^|\n)\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|override|virtual|async|sealed|extern|unsafe|new|partial)\s+)+[\w<>[\],.? ]+?\s+(\w+)\s*(?:<[^>]*>)?\s*\([^;{)]*\)\s*(?:where[^{]*)?\{/g;
const JS_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'function']);

function braceFunctions(code, re, nameGroups) {
  const out = [];
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(code)) !== null) {
    // `setTimeout(function () {...})` - это вызов, а не метод «setTimeout»: внутри скобок функция без имени
    // (ревью 30.10, В1). Ищем дальше с открывающей скобки - найдётся сама безымянная функция.
    if (m[3] && /\bfunction\b/.test(m[0].slice(m[0].indexOf('(')))) { re.lastIndex = m.index + m[0].indexOf('(') + 1; continue; }
    const name = nameGroups.map((g) => m[g]).find(Boolean) || '(anonymous)';
    if (JS_KEYWORDS.has(name)) continue;
    const open = m.index + m[0].length - 1;
    const close = braceEnd(code, open);
    out.push({ name, line: lineOf(code, m.index + (m[0].match(/^\s*/)[0].length)), end: lineOf(code, close), s: open, e: close + 1 });
  }
  return out;
}

function luaFunctions(code) {
  const out = [];
  const re = /\b(?:local\s+)?function\s+([\w.:]+)?\s*\(|\bfunction\s*\(/g;
  let m;
  while ((m = re.exec(code)) !== null) {
    let depth = 0;
    const tok = /\b(function|if|do|repeat|end|until)\b/g;
    tok.lastIndex = m.index;
    let t;
    let close = code.length;
    while ((t = tok.exec(code)) !== null) {
      if (['function', 'if', 'do', 'repeat'].includes(t[1])) depth++;
      else { depth--; if (depth === 0) { close = t.index + t[1].length; break; } }
    }
    out.push({ name: m[1] || '(anonymous)', line: lineOf(code, m.index), end: lineOf(code, close), s: m.index, e: close });
  }
  return out;
}

// Функции файла: [{ name, line, end, length, complexity }]. Вложенные функции считаются
// отдельно, их ветвления входят и во внешнюю - это нормально для поиска сложных мест.
function functions(text, lang) {
  const code = strip(text, lang);
  let list;
  if (lang === 'python') list = pythonFunctions(code);
  else if (lang === 'js') list = braceFunctions(code, JS_FUNC, [1, 2, 3]);
  else if (lang === 'csharp') list = braceFunctions(code, CS_FUNC, [1]);
  else list = luaFunctions(code);
  // Ветвление относится к самой внутренней функции, в которой оно стоит: обёртка
  // (function () { ... }()) вокруг всего файла не становится «самой сложной функцией».
  const cx = list.map(() => 1);
  const bySize = list.map((f, i) => i).sort((a, b) => (list[a].e - list[a].s) - (list[b].e - list[b].s));
  const re = new RegExp(DECISIONS[lang].source, 'g');
  let m;
  while ((m = re.exec(code)) !== null) {
    const k = bySize.find((i) => list[i].s <= m.index && m.index < list[i].e);
    if (k !== undefined) cx[k]++;
  }
  // Безымянная обёртка на весь файл ((function () { ... })()) - не «длинная функция» (ревью 30.10, В1).
  const total = code.split('\n').length;
  return list.map((f, i) => ({ name: f.name, line: f.line, end: f.end, length: f.end - f.line + 1, complexity: cx[i] }))
    .filter((f) => !(f.name === '(anonymous)' && f.line <= 5 && f.length >= total * 0.8 && total > 20));
}

// Токены для поиска повторов: [{ t, line }]. Имена и числа остаются как есть - ищем
// именно скопированный код, а не похожий по форме.
function tokens(text, lang) {
  const code = strip(text, lang);
  const out = [];
  const re = /[A-Za-z_$][\w$]*|\d[\w.]*|"[^"\n]*"|'[^'\n]*'|`[^`]*`|==|!=|<=|>=|=>|&&|\|\||[{}()[\];,.<>+\-*/%=!?:&|^~]/g;
  let line = 1;
  let last = 0;
  let m;
  while ((m = re.exec(code)) !== null) {
    for (let i = last; i < m.index; i++) if (code.charCodeAt(i) === 10) line++;
    last = m.index;
    out.push({ t: m[0], line });
  }
  return out;
}

module.exports = { LANGS, strip, functions, tokens, complexityOf, DECISIONS };
