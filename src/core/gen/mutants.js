'use strict';
// Мутанты для отбора предложенных тестов (задание 83, П-725): нарочно сломанный код в строках
// проверяемой функции. Тест остаётся, только если падает хотя бы на одном мутанте.
//
// Без разбора языка: маска строк и комментариев (их не трогаем), потом замены операторов,
// сравнений, логики, констант и `return` в коде. Каждый мутант - одна замена в одной строке.

// Маска: true - символ кода, false - строка или комментарий. lang: python | js | csharp | lua.
function codeMask(text, lang) {
  const mask = new Array(text.length).fill(true);
  const n = text.length;
  let i = 0;
  const off = (a, b) => { for (let k = a; k < b && k < n; k++) mask[k] = false; };
  while (i < n) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    // комментарии
    if ((lang === 'python' && c === '#') || ((lang === 'js' || lang === 'csharp') && two === '//') || (lang === 'lua' && two === '--' && text.slice(i, i + 4) !== '--[[')) {
      const e = text.indexOf('\n', i);
      const end = e < 0 ? n : e;
      off(i, end);
      i = end;
      continue;
    }
    if ((lang === 'js' || lang === 'csharp') && two === '/*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      off(i, end);
      i = end;
      continue;
    }
    if (lang === 'lua' && (text.startsWith('--[[', i) || two === '[[' || /^\[=+\[/.test(text.slice(i, i + 8)))) {
      const start = i;
      let j = text.startsWith('--', i) ? i + 2 : i;
      const m = text.slice(j).match(/^\[(=*)\[/);
      if (m) {
        const close = `]${m[1]}]`;
        const e = text.indexOf(close, j + m[0].length);
        const end = e < 0 ? n : e + close.length;
        off(start, end);
        i = end;
        continue;
      }
    }
    // строки
    if (lang === 'python' && (text.startsWith('"""', i) || text.startsWith("'''", i))) {
      const q = text.slice(i, i + 3);
      const e = text.indexOf(q, i + 3);
      const end = e < 0 ? n : e + 3;
      off(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'" || (lang === 'js' && c === '`')) {
      if (lang === 'csharp' && c === "'" ) {
        // символ C#: 'a', '\n'
        const m = text.slice(i, i + 4).match(/^'(\\.|[^\\'])'/);
        if (m) { off(i, i + m[0].length); i += m[0].length; continue; }
      }
      let j = i + 1;
      const verbatim = lang === 'csharp' && text[i - 1] === '@';
      while (j < n) {
        if (text[j] === '\\' && !verbatim) { j += 2; continue; }
        if (text[j] === c) { if (verbatim && text[j + 1] === c) { j += 2; continue; } break; }
        if (text[j] === '\n' && c !== '`' && !verbatim) break;
        j++;
      }
      off(i, j + 1);
      i = j + 1;
      continue;
    }
    i++;
  }
  return mask;
}

// Замены: [образец, на что, имя]. Образцы ищутся только в коде (по маске), целыми токенами.
const COMMON = [
  [/<=/g, '<', '<= -> <'],
  [/>=/g, '>', '>= -> >'],
  [/(?<![<>=!~])<(?![<=])/g, '<=', '< -> <='],
  [/(?<![<>=!-])>(?![>=])/g, '>=', '> -> >='],
  [/(?<=\s)\+(?=\s)/g, '-', '+ -> -'],
  [/(?<=\s)-(?=\s)/g, '+', '- -> +'],
  [/(?<=\s)\*(?=\s)/g, '/', '* -> /'],
  [/(?<=\s)\/(?=\s)/g, '*', '/ -> *'],
  [/(?<=\s)%(?=\s)/g, '*', '% -> *'],
];
const BY_LANG = {
  python: [
    [/==/g, '!=', '== -> !='],
    [/!=/g, '==', '!= -> =='],
    [/\band\b/g, 'or', 'and -> or'],
    [/\bor\b/g, 'and', 'or -> and'],
    [/\bnot\s+/g, '', 'not removed'],
    [/\bTrue\b/g, 'False', 'True -> False'],
    [/\bFalse\b/g, 'True', 'False -> True'],
    [/(?<=\s)\/\/(?=\s)/g, '*', '// -> *'],
  ],
  js: [
    [/===/g, '!==', '=== -> !=='],
    [/!==/g, '===', '!== -> ==='],
    [/(?<![=!])==(?!=)/g, '!=', '== -> !='],
    [/&&/g, '||', '&& -> ||'],
    [/\|\|/g, '&&', '|| -> &&'],
    [/\btrue\b/g, 'false', 'true -> false'],
    [/\bfalse\b/g, 'true', 'false -> true'],
  ],
  csharp: [
    [/==/g, '!=', '== -> !='],
    [/!=/g, '==', '!= -> =='],
    [/&&/g, '||', '&& -> ||'],
    [/\|\|/g, '&&', '|| -> &&'],
    [/\btrue\b/g, 'false', 'true -> false'],
    [/\bfalse\b/g, 'true', 'false -> true'],
  ],
  lua: [
    [/==/g, '~=', '== -> ~='],
    [/~=/g, '==', '~= -> =='],
    [/\band\b/g, 'or', 'and -> or'],
    [/\bor\b/g, 'and', 'or -> and'],
    [/\bnot\s+/g, '', 'not removed'],
    [/\btrue\b/g, 'false', 'true -> false'],
    [/\bfalse\b/g, 'true', 'false -> true'],
  ],
};
// Целые числа: n -> n + 1 (не в именах и не внутри дробей и 0x...).
const INT_RE = /(?<![\w.])\d+(?![\w.])/g;

function rulesFor(lang) {
  return COMMON.concat(BY_LANG[lang] || []);
}

// Строка - объявление функции, импорт или оформление: не мутируем (ломается разбор, а не поведение).
function skipLine(line, lang) {
  const s = line.trim();
  if (!s) return true;
  if (lang === 'python') return /^(def|class|import|from|@|async\s+def)\b/.test(s) || /^@/.test(s);
  if (lang === 'js') return /^(import|export\s+(\{|\*)|function\s*\*?\s*\w*\s*\(|class\b|\/\/)/.test(s) && !/\breturn\b/.test(s);
  if (lang === 'csharp') return /^(using|namespace|\[|public|private|internal|protected|static)\b.*\)\s*(\{|=>)?\s*$/.test(s) || /^using\b/.test(s);
  if (lang === 'lua') return /^(local\s+)?function\b/.test(s);
  return false;
}

// Мутанты в строках [from, to] (с 1, включительно). Возвращает [{ line, col, from, to, desc, text }],
// где text - весь файл с одной заменой. limit - не больше стольких на диапазон, разными правилами.
function mutate(text, lang, from = 1, to = Infinity, limit = 12) {
  const mask = codeMask(text, lang);
  const lines = text.split('\n');
  const starts = [];
  let pos = 0;
  for (const l of lines) { starts.push(pos); pos += l.length + 1; }
  const out = [];
  const seen = new Set();
  const add = (abs, len, rep, desc, lineNo) => {
    for (let k = abs; k < abs + len; k++) if (!mask[k]) return;
    const key = `${abs}:${rep}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ line: lineNo, col: abs - starts[lineNo - 1] + 1, from: text.slice(abs, abs + len), to: rep, desc, text: text.slice(0, abs) + rep + text.slice(abs + len) });
  };
  const last = Math.min(to, lines.length);
  for (let ln = Math.max(1, from); ln <= last; ln++) {
    const line = lines[ln - 1];
    if (skipLine(line, lang)) continue;
    const base = starts[ln - 1];
    for (const [re, rep, desc] of rulesFor(lang)) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line)) !== null) {
        add(base + m.index, m[0].length, rep, desc, ln);
        if (m[0].length === 0) re.lastIndex++;
      }
    }
    INT_RE.lastIndex = 0;
    let m;
    while ((m = INT_RE.exec(line)) !== null) add(base + m.index, m[0].length, String(Number(m[0]) + 1), `${m[0]} -> ${Number(m[0]) + 1}`, ln);
  }
  return spread(out, limit);
}

// Не больше limit мутантов: по кругу по правилам, чтобы не набрать десять «+1» подряд.
function spread(list, limit) {
  if (list.length <= limit) return list;
  const byKind = new Map();
  for (const m of list) {
    const k = m.desc.replace(/\d+/g, 'N');
    if (!byKind.has(k)) byKind.set(k, []);
    byKind.get(k).push(m);
  }
  const groups = [...byKind.values()];
  const out = [];
  for (let r = 0; out.length < limit; r++) {
    let any = false;
    for (const g of groups) {
      if (r < g.length && out.length < limit) { out.push(g[r]); any = true; }
    }
    if (!any) break;
  }
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

module.exports = { codeMask, mutate, rulesFor, skipLine, spread };
