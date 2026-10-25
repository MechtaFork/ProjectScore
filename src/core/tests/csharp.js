'use strict';
// Тесты C# (этап 4). Статика: [Fact]/[Theory]/[Test]/[TestMethod], пустые, вечные Skip,
// законы (FsCheck или свой Random с зерном).

const TEST_ATTR_RE = /^\s*\[(Fact|Theory|Test|TestMethod|TestCase)\b([^\]]*)\]/;

function testFiles(files) {
  return files.filter((f) => f.endsWith('.cs') && /(^|\/)[^/]*tests?[^/]*\//i.test(f) && !/(^|\/)(bin|obj)\//.test(f));
}

function staticScan(files, read) {
  const empty = [];
  const skipped = [];
  let laws = false;
  let count = 0;
  for (const f of testFiles(files)) {
    const text = read(f);
    if (text === null) continue;
    if (/FsCheck|new Random\(\s*\d+\s*\)|\bseed\b/i.test(text)) laws = true;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const a = lines[i].match(TEST_ATTR_RE);
      if (!a) continue;
      count++;
      let j = i + 1;
      while (j < lines.length && /^\s*(\[|\/\/)/.test(lines[j])) j++;
      const sig = (lines[j] || '').match(/(\w+)\s*\(/);
      const name = sig ? sig[1] : '?';
      if (/Skip\s*=/.test(a[2]) || lines.slice(i, j).some((s) => /\[Ignore\b/.test(s))) { skipped.push({ file: f, line: i + 1, name }); continue; }
      let depth = 0;
      let started = false;
      const body = [];
      for (let k = j; k < lines.length; k++) {
        body.push(lines[k]);
        // Скобки внутри строк и комментариев не считаем.
        const code = lines[k].replace(/@?"(?:[^"\\]|\\.|"")*"/g, '""').replace(/'(?:[^'\\]|\\.)'/g, "''").replace(/\/\/.*$/, '');
        for (const ch of code) {
          if (ch === '{') { depth++; started = true; } else if (ch === '}') depth--;
        }
        if (started && depth <= 0) break;
        if (!started && /=>/.test(lines[k]) && /;\s*$/.test(lines[k])) break;
      }
      if (!/\bAssert\.|\.Should\(|\bShould\w*\(|Assert\w*\(|\bVerify\w*\(|\bCheck\w*\(|throw\s/.test(body.join('\n'))) empty.push({ file: f, line: i + 1, name });
    }
  }
  return { empty, skipped, laws, count };
}

module.exports = { staticScan, testFiles };
