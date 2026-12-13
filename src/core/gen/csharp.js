'use strict';
// Предложенные тесты для C# (задание 83): публичные статические методы библиотек, на которые
// ссылается тестовый проект xUnit. Методы и их строки находятся по исходнику, вызываются через
// отражение маленькой программой-пробником (собирается во временной папке), тесты - класс xUnit в
// папке ScoreGen тестового проекта. Мутанты - пересборка в копии (dotnet test), поэтому их немного.

const fs = require('fs');
const path = require('path');
const { codeMask } = require('./mutants');
const { parseLines } = require('./python');

const PROBE_CS = path.join(__dirname, 'cs', 'Probe.cs');
const KINDS = { int: 'int', long: 'long', double: 'double', float: 'float', decimal: 'decimal', string: 'string', bool: 'bool', char: 'char', 'int[]': 'int[]', 'double[]': 'double[]', 'string[]': 'string[]' };
const IMPURE_RE = /\b(Console|File|Directory|Path|Process|Random|Environment|Thread|Task|HttpClient|WebClient|Registry|Stopwatch|Guid|Debug|Trace|Application|Dispatcher|MessageBox)\b|DateTime(Offset)?\.(Now|Today|UtcNow)|\bawait\b|\block\s*\(/;
const MAX_METHODS = 60;

function attrOf(xml, tag) {
  const m = String(xml || '').match(new RegExp(`<${tag}>([^<]+)</${tag}>`));
  return m ? m[1].trim() : null;
}

// Пары «тестовый проект xUnit -> библиотека без окон».
function pairs(files, read) {
  const out = [];
  for (const f of files.filter((x) => x.endsWith('.csproj'))) {
    const xml = read(f) || '';
    if (!/Include="xunit"/i.test(xml)) continue;
    const dir = path.posix.dirname(f);
    for (const m of xml.matchAll(/<ProjectReference\s+Include="([^"]+)"/g)) {
      const lib = path.posix.normalize(path.posix.join(dir, m[1].replace(/\\/g, '/')));
      if (!files.includes(lib)) continue;
      const lx = read(lib) || '';
      if (/<UseWPF>\s*true|<UseWindowsForms>\s*true|<OutputType>\s*(Win)?Exe/i.test(lx)) continue;
      out.push({ test: f, testDir: dir, lib, libDir: path.posix.dirname(lib), asm: attrOf(lx, 'AssemblyName') || path.posix.basename(lib, '.csproj'), tfm: (attrOf(xml, 'TargetFramework') || (attrOf(xml, 'TargetFrameworks') || 'net8.0').split(';')[0]) });
    }
  }
  return out;
}

function found(files, read) {
  return pairs(files, read).length > 0;
}

// Публичные статические методы файла: [{ cls, name, kinds, params, start, end, ints, strs }].
function methods(text) {
  const mask = codeMask(text, 'csharp');
  const lineOf = (i) => text.slice(0, i).split('\n').length;
  const out = [];
  const re = /public\s+static\s+(?:(?:readonly|unsafe|extern|new|partial)\s+)*([\w<>[\],.?]+)\s+([A-Z_]\w*)\s*\(([^)]*)\)\s*(=>|\{|\r?\n|where\b)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!mask[m.index]) continue;
    const ret = m[1];
    if (ret === 'void' || ret === 'class' || /^(operator|implicit|explicit)$/.test(m[2])) continue;
    const ps = m[3].trim() ? m[3].split(',').map((p) => p.trim()) : [];
    if (!ps.length || ps.length > 5) continue;
    const kinds = [];
    const names = [];
    let ok = true;
    for (const p of ps) {
      const q = p.replace(/^(this|params)\s+/, '').replace(/\s*=.*$/, '');
      const pm = q.match(/^([\w[\]?]+)\s+(\w+)$/);
      if (!pm || /^(ref|out|in)\b/.test(q)) { ok = false; break; }
      const k = KINDS[pm[1].replace(/\?$/, '')];
      if (!k) { ok = false; break; }
      kinds.push(k);
      names.push(pm[2]);
    }
    if (!ok) continue;
    // Класс: последний class/struct/record до метода.
    let cls = null;
    for (const c of text.slice(0, m.index).matchAll(/\b(?:class|struct|record)\s+([A-Za-z_]\w*)/g)) if (mask[c.index]) cls = c[1];
    if (!cls) continue;
    // Конец тела: «=> ...;» или парная скобка.
    let end = -1;
    if (m[4] === '=>') {
      for (let i = m.index + m[0].length; i < text.length; i++) if (mask[i] && text[i] === ';') { end = i; break; }
    } else {
      let i = m.index + m[0].length - 1;
      while (i < text.length && !(mask[i] && (text[i] === '{' || (text[i] === '=' && text[i + 1] === '>')))) i++;
      if (text[i] === '=') {
        for (; i < text.length; i++) if (mask[i] && text[i] === ';') { end = i; break; }
      } else {
        let depth = 0;
        for (; i < text.length; i++) {
          if (!mask[i]) continue;
          if (text[i] === '{') depth++;
          else if (text[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
        }
      }
    }
    if (end < 0) continue;
    const body = text.slice(m.index, end + 1);
    if (IMPURE_RE.test(body.replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\])*"/g, '""'))) continue;
    const ints = [...new Set([...body.matchAll(/(?<![\w.])(\d{1,9})(?![\w.])/g)].map((x) => Number(x[1])))].slice(0, 12);
    const strs = [...new Set([...body.matchAll(/"((?:[^"\\\n]){1,30})"/g)].map((x) => x[1]))].slice(0, 12);
    out.push({ cls, name: m[2], kinds, params: names, start: lineOf(m.index), end: lineOf(end), ints, strs, ret });
  }
  return out;
}

const PROBE_PROJ = (tfm, lib) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>${tfm}</TargetFramework>
    <Nullable>disable</Nullable>
    <ImplicitUsings>disable</ImplicitUsings>
    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>
    <NoWarn>$(NoWarn);CS8632;CS0168;CS1591</NoWarn>
    <AssemblyName>psgen-probe</AssemblyName>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="${lib}" />
  </ItemGroup>
</Project>
`;

const dotnetEnv = (ctx) => Object.assign({}, process.env, { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', MSBUILDDISABLENODEREUSE: '1', PROJECTSCORE_RUN: '1' });

async function prepare(ctx) {
  ctx.pairs = pairs(ctx.files, ctx.read);
  for (const p of ctx.pairs) {
    const r = await ctx.run('dotnet', ['build', path.join(ctx.dir, p.test), '-c', 'Debug', '-nologo', '-v', 'q', '-p:TreatWarningsAsErrors=false'], { cwd: ctx.dir, env: dotnetEnv(ctx), timeout: 10 * 60000, signal: ctx.signal });
    if (r.error) return { error: 'no-dotnet' };
    if (r.code !== 0) return { error: 'build-failed' };
  }
  return null;
}

async function probe(ctx) {
  const targets = [];
  const dropped = [];
  const skipped = [];
  for (const [pi, p] of ctx.pairs.entries()) {
    const specs = [];
    for (const f of ctx.files.filter((x) => x.startsWith(`${p.libDir}/`) && x.endsWith('.cs') && !/\/(obj|bin)\//.test(x))) {
      const text = ctx.read(f);
      if (!text) continue;
      for (const m of methods(text)) specs.push(Object.assign({ file: f, id: `${m.cls}.${m.name}/${m.kinds.length}#${f}:${m.start}` }, m));
    }
    if (!specs.length) continue;
    const pdir = path.join(ctx.base, `probe${pi}`);
    fs.mkdirSync(pdir, { recursive: true });
    fs.copyFileSync(PROBE_CS, path.join(pdir, 'Probe.cs'));
    fs.writeFileSync(path.join(pdir, 'psgen-probe.csproj'), PROBE_PROJ(p.tfm, path.join(ctx.dir, p.lib)));
    const outDir = path.join(pdir, 'out');
    const b = await ctx.run('dotnet', ['build', path.join(pdir, 'psgen-probe.csproj'), '-c', 'Debug', '-nologo', '-v', 'q', '-o', outDir], { cwd: pdir, env: dotnetEnv(ctx), timeout: 10 * 60000, signal: ctx.signal });
    if (b.code !== 0) { skipped.push({ file: p.lib, why: 'probe build failed' }); continue; }
    let todo = specs.slice(0, MAX_METHODS);
    for (let attempt = 0; attempt < 4 && todo.length; attempt++) {
      fs.writeFileSync(path.join(pdir, 'spec.json'), JSON.stringify(todo));
      const r = await ctx.run('dotnet', [path.join(outDir, 'psgen-probe.dll'), path.join(pdir, 'spec.json'), p.asm], { cwd: pdir, env: dotnetEnv(ctx), timeout: ctx.probeTimeout || 120000, signal: ctx.signal });
      let started = null;
      const doneIds = new Set();
      let done = false;
      for (const l of parseLines(r.stdout)) {
        if (l.start_probe) { started = l.start_probe; continue; }
        if (l.done) { done = true; continue; }
        const spec = todo.find((s) => s.id === l.id);
        if (!spec) continue;
        doneIds.add(l.id);
        started = null;
        if (l.dropped) dropped.push({ file: spec.file, name: `${spec.cls}.${spec.name}`, why: l.dropped });
        else targets.push(Object.assign({}, spec, { pair: p, full: l.full, cases: l.cases }));
      }
      if (done) break;
      if (started) {
        const s = todo.find((x) => x.id === started);
        if (s) dropped.push({ file: s.file, name: `${s.cls}.${s.name}`, why: 'hangs or crashes' });
        doneIds.add(started);
      } else break;
      todo = todo.filter((s) => !doneIds.has(s.id));
    }
  }
  return { targets, dropped, skipped };
}

const testPath = (t) => `${t.pair.testDir}/ScoreGen/ScoreGen_${t.cls}.cs`;
// Имя метода теста: имя + число параметров, если есть перегрузки.
function methodName(t, all) {
  const same = all.filter((x) => x.cls === t.cls && x.name === t.name);
  return same.length > 1 ? `${t.name}_${t.kinds.length}${same.filter((x) => x.kinds.length === t.kinds.length).length > 1 ? `_${t.start}` : ''}` : t.name;
}
const testId = (t, all) => `${testPath(t)}::ScoreGen_${t.cls}.${methodName(t, all || [t])}`;

function render(cls, targets, notes = new Map(), version = '') {
  const L = [];
  L.push(`// ProjectScore ${version}: tests written without AI from the current answers of the methods of ${cls}`);
  L.push('// (characterization). Each test stays only because it catches a deliberate bug (a mutant) in the code.');
  for (const t of targets) { const n = notes.get(testId(t, targets)); if (n) L.push(`//   ${methodName(t, targets)}: ${n}`); }
  L.push('// If a method was changed on purpose, update its lines or delete its test.');
  L.push('#nullable disable');
  L.push('#pragma warning disable');
  L.push('using System;');
  L.push('using Xunit;');
  L.push('');
  L.push('namespace ProjectScore.Generated');
  L.push('{');
  L.push(`    public class ScoreGen_${cls}`);
  L.push('    {');
  L.push('        private static object Call(Func<object> f)');
  L.push('        {');
  L.push('            try { return f(); } catch (Exception e) { return "raises " + e.GetType().Name; }');
  L.push('        }');
  for (const t of targets) {
    L.push('');
    L.push('        [Fact]');
    L.push(`        public void ${methodName(t, targets)}()`);
    L.push('        {');
    for (const c of t.cases) {
      const exp = c.expect === 'ok' ? `(object)(${c.value})` : JSON.stringify(`raises ${c.value}`);
      L.push(`            Assert.Equal(${exp}, Call(() => ${t.full}.${t.name}(${c.args})));`);
    }
    L.push('        }');
  }
  L.push('    }');
  L.push('}');
  L.push('');
  return L.join('\n');
}

function files(targets, notes, version) {
  const byPath = new Map();
  for (const t of targets) {
    const p = testPath(t);
    if (!byPath.has(p)) byPath.set(p, []);
    byPath.get(p).push(t);
  }
  return [...byPath].sort((a, b) => a[0].localeCompare(b[0])).map(([p, list]) => {
    const sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name) || a.kinds.length - b.kinds.length || a.start - b.start);
    return { path: p, content: render(sorted[0].cls, sorted, notes, version), tests: sorted.map((t) => ({ id: testId(t, sorted), target: t })) };
  });
}

// TRX: testName «ProjectScore.Generated.ScoreGen_X.M» -> id файла.
function parseTrx(xml, idOf) {
  const out = new Map();
  for (const m of String(xml).matchAll(/<UnitTestResult\b[^>]*>/g)) {
    const name = (m[0].match(/\stestName="([^"]*)"/) || [])[1];
    const outcome = (m[0].match(/\soutcome="([^"]*)"/) || [])[1];
    if (!name) continue;
    const short = name.replace(/^ProjectScore\.Generated\./, '');
    const id = idOf(short);
    if (id) out.set(id, outcome === 'Passed' ? 'pass' : 'fail');
  }
  return out;
}

async function runTests(ctx, paths) {
  const results = new Map();
  let buildFailed = false;
  let error = null;
  const byTest = new Map();
  for (const p of paths) {
    const pair = (ctx.pairs || []).find((x) => p.startsWith(`${x.testDir}/`));
    if (!pair) continue;
    if (!byTest.has(pair.test)) byTest.set(pair.test, []);
    byTest.get(pair.test).push(p);
  }
  for (const [test, list] of byTest) {
    const trxDir = path.join(ctx.base, 'trx');
    const trx = path.join(trxDir, `r${Date.now()}.trx`);
    const r = await ctx.run('dotnet', ['test', path.join(ctx.dir, test), '-c', 'Debug', '--no-restore', '-nologo', '-v', 'q', '-p:TreatWarningsAsErrors=false',
      '--filter', 'FullyQualifiedName~ProjectScore.Generated', '--results-directory', trxDir, '--logger', `trx;LogFileName=${path.basename(trx)}`],
    { cwd: ctx.dir, env: dotnetEnv(ctx), timeout: ctx.testTimeout || 5 * 60000, signal: ctx.signal });
    if (r.error) { error = r.error; break; }
    let xml = null;
    try { xml = fs.readFileSync(trx, 'utf8'); } catch { /* нет отчёта */ }
    if (xml === null) { buildFailed = true; continue; }
    const idOf = (short) => {
      const p = list.find((x) => short.startsWith(`${path.posix.basename(x, '.cs')}.`));
      return p ? `${p}::${short}` : null;
    };
    for (const [k, v] of parseTrx(xml, idOf)) results.set(k, v);
  }
  return { results, hung: null, loadErrors: [], error, buildFailed, timedOut: false };
}

module.exports = { lang: 'csharp', mutLang: 'csharp', found, pairs, methods, prepare, probe, files, render, runTests, testId, testPath, parseTrx, maxMutants: 40 };
