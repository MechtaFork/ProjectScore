'use strict';
// Предложенные тесты для модов Teardown (задание 83): харнесс проекта (_shared/harness/run.py, Lua 5.1
// через lupa) грузит main.lua мода, пробник вызывает его функции верхнего уровня без вызовов игры.
// Закон - tests/score_gen_law.lua мода: его сам берёт ci_all.py, как остальные законы.

const fs = require('fs');
const path = require('path');

const HARNESS = '_shared/harness/run.py';
const COMMON = fs.readFileSync(path.join(__dirname, 'lua', 'common.lua'), 'utf8');
const PROBE = fs.readFileSync(path.join(__dirname, 'lua', 'probe.lua'), 'utf8');

function mods(files) {
  return files.filter((f) => /^[^/]+\/mod\/main\.lua$/.test(f)).map((f) => f.split('/')[0]).sort();
}

function found(files) {
  return files.includes(HARNESS) && mods(files).length > 0;
}

const luaStr = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// Строки пробника: PSGEN<tab>вид<tab>...
function parseProbe(text, mod) {
  const cases = new Map();
  const targets = [];
  const dropped = [];
  let done = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith('PSGEN\t')) continue;
    const p = line.split('\t').slice(1);
    if (p[0] === 'done') { done = true; break; }   // харнесс гоняет сценарий дважды (одна и две VM)
    if (p[0] === 'case') {
      if (!cases.has(p[1])) cases.set(p[1], []);
      cases.get(p[1]).push({ args: p[2], value: p.slice(3).join('\t') });
    } else if (p[0] === 'drop') {
      dropped.push({ file: `${mod}/mod/main.lua`, name: p[1], why: p.slice(4).join('\t') });
    } else if (p[0] === 'fn') {
      const params = p[4] ? p[4].split(',') : [];
      targets.push({ file: `${mod}/mod/main.lua`, mod, name: p[1], start: Number(p[2]), end: Number(p[3]), params, kinds: (p[5] || '').split(','), cases: (cases.get(p[1]) || []).map((c) => ({ args: c.args, expect: c.value === 'raises' ? 'raises' : 'ok', value: c.value })) });
    }
  }
  return { targets: targets.filter((t) => t.cases.length), dropped, done };
}

function harnessArgs(ctx, mod, scenario) {
  return [path.join(ctx.dir, HARNESS), path.join(ctx.dir, mod, 'mod'), scenario];
}

const ENV = () => Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' });

async function probe(ctx) {
  const targets = [];
  const dropped = [];
  const skipped = [];
  for (const mod of mods(ctx.files)) {
    if (ctx.signal && ctx.signal.aborted) break;
    const scen = path.join(ctx.base, `psgen-probe-${mod}.lua`);
    fs.writeFileSync(scen, `local PS_MAIN = ${luaStr(path.join(ctx.dir, mod, 'mod', 'main.lua'))}\n${COMMON}\n${PROBE}`);
    const r = await ctx.run(ctx.python, harnessArgs(ctx, mod, scen), { cwd: ctx.dir, env: ENV(), timeout: ctx.probeTimeout || 120000, signal: ctx.signal });
    if (r.error) return { error: 'no-python', targets: [], dropped: [], skipped };
    const p = parseProbe(r.stdout, mod);
    if (!p.done) { skipped.push({ file: `${mod}/mod/main.lua`, why: /No module named/.test(r.stderr) ? 'no lupa in the project Python' : 'harness failed' }); continue; }
    targets.push(...p.targets);
    dropped.push(...p.dropped);
  }
  return { targets, dropped, skipped };
}

const testPath = (t) => `${t.mod}/tests/score_gen_law.lua`;
const testId = (t) => `${testPath(t)}::${t.name}`;

function render(mod, targets, notes = new Map(), version = '') {
  const L = [];
  L.push(`-- ProjectScore ${version}: a law written without AI from the current answers of the functions of ${mod}/mod/main.lua`);
  L.push('-- (characterization). Each function stays only because its table catches a deliberate bug (a mutant) in the code.');
  for (const t of targets) { const n = notes.get(testId(t)); if (n) L.push(`--   ${t.name}: ${n}`); }
  L.push('-- If a function was changed on purpose, update its lines or delete them. Top-level local functions are');
  L.push('-- made visible for the law (same lines, only "local " dropped while loading).');
  L.push(COMMON.trimEnd());
  L.push('');
  L.push('local function law(name, args, n, expected)');
  L.push('\tlocal got = PS.call(PS.env[name], args, n)');
  L.push('\tT.check(got == expected, "score-gen " .. name .. ": " .. (PS.ser(args) or "?") .. " -> " .. tostring(got) .. ", expected " .. expected)');
  L.push('end');
  for (const t of targets) {
    L.push('');
    L.push(`-- ${t.name}(${t.params.join(', ')})`);
    for (const c of t.cases) L.push(`law(${luaStr(t.name)}, ${c.args}, ${t.params.length}, ${luaStr(c.value)})`);
  }
  L.push('');
  return L.join('\n');
}

function files(targets, notes, version) {
  const byMod = new Map();
  for (const t of targets) {
    if (!byMod.has(t.mod)) byMod.set(t.mod, []);
    byMod.get(t.mod).push(t);
  }
  return [...byMod].sort((a, b) => a[0].localeCompare(b[0])).map(([mod, list]) => {
    const sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    return { path: testPath(sorted[0]), content: render(mod, sorted, notes, version), tests: sorted.map((t) => ({ id: testId(t), target: t })) };
  });
}

// Вывод харнесса: «FAIL score-gen <name>: ...» - имя не прошло; есть RESULT - остальные прошли.
function parseRun(text, file, names) {
  const results = new Map();
  const t = String(text);
  if (!/^RESULT:/m.test(t)) return { results, loaded: false };
  const failed = new Set();
  for (const m of t.matchAll(/FAIL score-gen ([\w.]+):/g)) failed.add(m[1]);
  for (const n of names) results.set(`${file}::${n}`, failed.has(n) ? 'fail' : 'pass');
  return { results, loaded: true };
}

async function runTests(ctx, paths) {
  const results = new Map();
  const loadErrors = [];
  let timedOut = false;
  let error = null;
  for (const p of paths) {
    const mod = p.split('/')[0];
    const text = fs.readFileSync(path.join(ctx.dir, p), 'utf8');
    const names = [...new Set([...text.matchAll(/^law\("([\w.]+)"/gm)].map((m) => m[1]))];
    const r = await ctx.run(ctx.python, harnessArgs(ctx, mod, path.join(ctx.dir, p)), { cwd: ctx.dir, env: ENV(), timeout: ctx.testTimeout || 60000, signal: ctx.signal });
    if (r.error) { error = r.error; break; }
    if (r.timedOut) timedOut = true;
    const got = parseRun(`${r.stdout}\n${r.stderr}`, p, names);
    if (!got.loaded) loadErrors.push(p);
    // Харнесс отказывает и при ошибках движка без проваленных проверок: тогда никто не прошёл.
    const anyFail = [...got.results.values()].includes('fail');
    for (const [k, v] of got.results) results.set(k, r.code !== 0 && !anyFail ? 'error' : v);
  }
  return { results, hung: null, loadErrors, error, timedOut };
}

module.exports = { lang: 'lua', mutLang: 'lua', found, mods, probe, files, render, runTests, testId, testPath, parseProbe, parseRun, maxMutants: 200 };
