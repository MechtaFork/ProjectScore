'use strict';
// Прогон тестов JS / Electron / веб (этап 4).
// По умолчанию - только быстрые unit-тесты (node --test, jest, mocha) под c8 (покрытие по
// ветвям через NODE_V8_COVERAGE). Playwright-тесты страниц - только по «полному прогону»
// и только если тесты сами заглушают захват мыши (requestPointerLock); тесты окон
// Electron не запускаются никогда: они уже зажимали курсор Алексея.

const fs = require('fs');
const path = require('path');
const { runAsync } = require('../run');
const common = require('./common');
const jsStatic = require('./js');

const C8 = path.join(__dirname, '..', '..', '..', 'node_modules', 'c8', 'bin', 'c8.js');
const PW_RE = /\bplaywright\b/;
const ELECTRON_RE = /\belectron\b|_electron|electron-mocha|spectron/;

// Пакеты проекта: package.json в корне и до двух уровней вглубь.
function packages(files, read) {
  const out = [];
  for (const f of files) {
    if (path.posix.basename(f) !== 'package.json' || f.split('/').length > 3 || /(^|\/)(node_modules|tests?|fixtures|wip|dist)\//.test(f)) continue;
    let json;
    try { json = JSON.parse(read(f) || ''); } catch { continue; }
    const scripts = (json && json.scripts) || {};
    const deps = Object.keys(Object.assign({}, json.dependencies, json.devDependencies));
    out.push({ dir: path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f), name: json.name || f, scripts, deps });
  }
  return out;
}

// Пакеты, которых нет: «Cannot find module 'x'» (не относительные пути).
function missingModules(output) {
  const out = new Set();
  for (const m of String(output).matchAll(/Cannot find (?:module|package) '([^'.\\/][^']*)'/g)) {
    const name = m[1].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0];
    if (!/^node:/.test(name)) out.add(name);
  }
  return [...out].sort();
}

// Команда без путей к файлам и папкам: «electron/shell.test.js», «tests\electron» уходят.
function withoutPaths(cmd) {
  return String(cmd || '').split(/\s+/).filter((t) => !/[\\/]|\.(c|m)?[jt]s$/i.test(t)).join(' ');
}

// Какой скрипт - unit, какой - тесты страниц, какой - окна Electron.
function plan(pkg) {
  const s = pkg.scripts;
  const isPw = (cmd) => PW_RE.test(cmd || '');
  // Слово electron в ПУТИ файла (node --test electron/shell.test.js) - не признак окна (ревью 30.10, Б1).
  const isEl = (cmd) => ELECTRON_RE.test(withoutPaths(cmd)) || /app\.config/.test(cmd || '');
  let unit = null;
  if (s['test:unit']) unit = 'test:unit';
  else if (s.test && !isPw(s.test) && !isEl(s.test) && !/no test specified/.test(s.test)) unit = 'test';
  let web = null;
  for (const k of ['test:web', 'test']) if (!web && s[k] && isPw(s[k]) && !isEl(s[k])) web = k;
  const app = Object.keys(s).find((k) => /^test:(app|e2e|electron)$/.test(k) || (k.startsWith('test') && isEl(s[k]) && k !== unit)) || null;
  return { unit, web, app };
}

// Тесты сами заглушают захват мыши: только тогда Playwright можно запускать.
function stubsPointerLock(files, read, dir) {
  return files.some((f) => (dir === '' || f.startsWith(`${dir}/`)) && jsStatic.TEST_FILE_RE.test(f)
    && /requestPointerLock\s*=/.test(read(f) || ''));
}

function headlessConfig(files, read, dir) {
  const cfg = files.filter((f) => path.posix.dirname(f) === (dir || '.') && /^playwright(\.[\w-]+)?\.config\.[cm]?[jt]s$/.test(path.posix.basename(f)) && !/app/.test(f));
  return cfg.every((f) => !/headless\s*:\s*false/.test(read(f) || ''));
}

// Итог прогона по выводу: node --test, Playwright, Jest, Mocha.
function parseOutput(text) {
  const t = String(text);
  const num = (re) => { const m = t.match(re); return m ? Number(m[1]) : null; };
  // node --test (ℹ tests 12 / ℹ pass 11 / ℹ fail 1 / ℹ skipped 0) или TAP (# tests 12).
  const nodeTotal = num(/^(?:ℹ|#) tests (\d+)/m);
  if (nodeTotal !== null) {
    const failed = num(/^(?:ℹ|#) fail (\d+)/m) || 0;
    const skipped = (num(/^(?:ℹ|#) skipped (\d+)/m) || 0) + (num(/^(?:ℹ|#) todo (\d+)/m) || 0);
    const tests = [];
    const seen = new Set();
    for (const m of t.matchAll(/^\s*([✔✖])\s+(.+?)\s+\(([\d.]+)ms\)\s*$/gm)) {
      const key = `${m[1]}${m[2]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      tests.push({ name: m[2], time: Number(m[3]) / 1000, status: m[1] === '✔' ? 'passed' : 'failed' });
    }
    return { summary: { total: nodeTotal, passed: nodeTotal - failed - skipped, failed, skipped, time: (num(/^(?:ℹ|#) duration_ms ([\d.]+)/m) || 0) / 1000 }, tests };
  }
  // Playwright: «12 passed», «1 failed», «2 skipped».
  const pwPassed = num(/^\s*(\d+) passed\b/m);
  if (pwPassed !== null || /^\s*\d+ failed\b/m.test(t)) {
    const failed = num(/^\s*(\d+) failed\b/m) || 0;
    const skipped = num(/^\s*(\d+) skipped\b/m) || 0;
    const flaky = num(/^\s*(\d+) flaky\b/m) || 0;
    const tests = [...t.matchAll(/^\s*\d+\)\s+.*?›\s+(.+?)\s*$/gm)].map((m) => ({ name: m[1], time: 0, status: 'failed' }));
    const passed = (pwPassed || 0) + flaky;
    return { summary: { total: passed + failed + skipped, passed, failed, skipped, time: 0 }, tests, flaky };
  }
  // Jest: «Tests: 1 failed, 10 passed, 11 total».
  const jest = t.match(/^Tests:\s+(.*?)(\d+) total/m);
  if (jest) {
    const part = (k) => { const m = jest[1].match(new RegExp(`(\\d+) ${k}`)); return m ? Number(m[1]) : 0; };
    return { summary: { total: Number(jest[2]), passed: part('passed'), failed: part('failed'), skipped: part('skipped') + part('todo'), time: 0 }, tests: [] };
  }
  // Mocha: «10 passing», «1 failing», «2 pending».
  const passing = num(/^\s*(\d+) passing\b/m);
  if (passing !== null) {
    const failed = num(/^\s*(\d+) failing\b/m) || 0;
    const skipped = num(/^\s*(\d+) pending\b/m) || 0;
    return { summary: { total: passing + failed + skipped, passed: passing, failed, skipped, time: 0 }, tests: [] };
  }
  return { summary: null, tests: [] };
}

// coverage-final.json (istanbul, из c8) -> файлы карты покрытия.
function parseIstanbul(json, root, read) {
  const out = [];
  for (const [abs, d] of Object.entries(json || {})) {
    const rel = path.relative(root, d.path || abs).replace(/\\/g, '/');
    if (rel.startsWith('..') || /(^|\/)(node_modules|tests?|__tests__|fixtures|coverage)\//.test(rel) || jsStatic.TEST_FILE_RE.test(rel)) continue;
    const lineHits = new Map();
    for (const [id, loc] of Object.entries(d.statementMap || {})) {
      const n = loc.start.line;
      lineHits.set(n, Math.max(lineHits.get(n) || 0, (d.s || {})[id] || 0));
    }
    const covered = [...lineHits].filter(([, c]) => c > 0).map(([n]) => n).sort((a, b) => a - b);
    const missing = [...lineHits].filter(([, c]) => c === 0).map(([n]) => n).sort((a, b) => a - b);
    let bTotal = 0;
    let bCovered = 0;
    const partial = new Set();
    for (const [id, br] of Object.entries(d.branchMap || {})) {
      const counts = (d.b || {})[id] || [];
      bTotal += counts.length;
      bCovered += counts.filter((c) => c > 0).length;
      const line = (br.loc || (br.locations && br.locations[0]) || { start: { line: 0 } }).start.line;
      if (counts.some((c) => c === 0) && (lineHits.get(line) || 0) > 0) partial.add(line);
    }
    if (lineHits.size === 0) continue;
    const cls = common.classify(rel, read(rel));
    out.push({
      file: rel,
      lines: { covered: covered.length, total: lineHits.size },
      branches: { covered: bCovered, total: bTotal },
      missing,
      covered,
      partial: [...partial].sort((a, b) => a - b),
      ui: cls.ui,
      core: cls.core,
    });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

function npmCommand(script) {
  if (script === NODE_TEST) return 'node --test';
  return `npm run ${script} --silent`;
}

// Нет скрипта test, но тесты на node:test есть (ревью 30.10, В10: DachaSite - tests/ со своим package.json
// и скриптом-заглушкой npm). Тогда запускаем сам `node --test` в папке тестов (или в корне, если там нет
// package.json): он найдёт *.test.js сам. Зависимости - из package.json этой папки.
const NODE_TEST = '__node_test__';
const NODE_TEST_RE = /require\(\s*['"]node:test['"]\s*\)|from\s+['"]node:test['"]/;
function nodeTestPackages(files, read, testFilesList) {
  const dirs = new Set();
  for (const f of testFilesList) {
    if (!NODE_TEST_RE.test(read(f) || '')) continue;
    const d = path.posix.dirname(f);
    dirs.add(files.includes(`${d}/package.json`) ? d : '');
  }
  return [...dirs].sort().map((dir) => {
    let deps = [];
    try {
      const j = JSON.parse(read(dir ? `${dir}/package.json` : 'package.json') || '{}');
      deps = Object.keys(Object.assign({}, j.dependencies, j.devDependencies));
    } catch { deps = []; }
    return { dir, name: `node --test (${dir || '.'})`, scripts: {}, deps, plan: { unit: NODE_TEST, web: null, app: null } };
  });
}

// Один скрипт в копии под c8: { parsed, files, output, code, timedOut, cancelled }.
async function runScript(copy, pkgDir, script, opts, withCoverage) {
  const run = opts.runAsync || runAsync;
  const cwd = path.join(copy.dir, pkgDir);
  const tmp = path.join(copy.base, `js-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const v8 = path.join(tmp, 'v8');
  fs.mkdirSync(v8, { recursive: true });
  const env = Object.assign({}, process.env, { CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', PROJECTSCORE_RUN: '1', ELECTRON_RUN_AS_NODE: '' }, opts.env || {});
  // Свои переменные запуска ProjectScore (node --test, c8) детям не передаём: иначе
  // node --test проекта решит, что он внутри чужого прогона, и не запустит файлы.
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_V8_COVERAGE;
  if (withCoverage) env.NODE_V8_COVERAGE = v8;
  const r = await run(npmCommand(script), [], { cwd, env, shell: true, timeout: opts.timeout || 20 * 60000, signal: opts.signal });
  const out = `${r.stdout}\n${r.stderr}`;
  let files = null;
  if (withCoverage && fs.readdirSync(v8).length) {
    const report = path.join(tmp, 'report');
    const rr = await run(process.execPath, [C8, 'report', '--temp-directory', v8, '--report-dir', report, '--reporter', 'json', '--exclude-after-remap'],
      { cwd, env: Object.assign({}, process.env), timeout: 5 * 60000 });
    try {
      files = parseIstanbul(JSON.parse(fs.readFileSync(path.join(report, 'coverage-final.json'), 'utf8')), copy.dir, opts.read);
    } catch { files = rr.code === 0 ? [] : null; }
  }
  return { parsed: parseOutput(out), files, output: out.slice(-4000), code: r.code, timedOut: r.timedOut, cancelled: r.cancelled };
}

// opts: { files, read, deep: { full, flaky, mutants }, signal, onProgress, runAsync }
async function analyze(root, opts = {}) {
  const { files, read } = opts;
  const tf = jsStatic.testFiles(files);
  const result = { lang: 'js', found: tf.length > 0, testFiles: tf.length, notes: [], packages: [] };
  if (!result.found) return result;
  const pkgs = packages(files, read).map((p) => Object.assign(p, { plan: plan(p) })).filter((p) => p.plan.unit || p.plan.web || p.plan.app);
  if (pkgs.length === 0) {
    const nt = nodeTestPackages(files, read, tf);
    if (nt.length === 0) { result.notes.push('no-test-script'); return result; }
    pkgs.push(...nt);
    result.notes.push(`node-test-direct:${nt.map((p) => p.dir || '.').join(',')}`);
  }
  const deep = opts.deep || {};
  const progress = opts.onProgress || (() => {});
  const copy = common.copyProject(root);
  try {
    const all = { tests: [], summary: { total: 0, passed: 0, failed: 0, skipped: 0, time: 0 }, files: [] };
    let ran = false;
    let covered = false;
    const add = (r) => {
      if (!r.parsed.summary) return;
      ran = true;
      for (const k of ['total', 'passed', 'failed', 'skipped', 'time']) all.summary[k] += r.parsed.summary[k] || 0;
      all.tests.push(...r.parsed.tests);
    };
    for (const p of pkgs) {
      if (opts.signal && opts.signal.aborted) break;
      const info = { dir: p.dir || '.', unit: p.plan.unit, web: p.plan.web, app: p.plan.app, ran: [] };
      result.packages.push(info);
      // Зависимости не поставлены (нет node_modules): прогон дал бы ложные красные.
      // По кнопке «Поставить зависимости во временной копии» (ревью 30.10, Б7, ответ Алексея «3») - npm ci
      // в КОПИИ (проект не трогается), без скриптов установки пакетов (чужой код не исполняется при установке).
      if ((p.plan.unit || p.plan.web) && p.deps.length && !fs.existsSync(path.join(root, p.dir, 'node_modules')) && deep.deps) {
        progress('tests.deps');
        const cwd = path.join(copy.dir, p.dir);
        const lock = fs.existsSync(path.join(cwd, 'package-lock.json'));
        const ir = await (opts.runAsync || runAsync)(lock ? 'npm ci --no-audit --no-fund --ignore-scripts' : 'npm install --no-audit --no-fund --ignore-scripts', [],
          { cwd, shell: true, timeout: opts.depsTimeout || 15 * 60000, signal: opts.signal, env: Object.assign({}, process.env, { CI: '1' }) });
        if (ir.cancelled) { result.notes.push('cancelled'); return result; }
        if (ir.code === 0 && !ir.timedOut && fs.existsSync(path.join(cwd, 'node_modules'))) result.notes.push(`deps-in-copy:${p.dir || '.'}`);
        else { result.notes.push(`deps-failed:${p.dir || '.'}`); result.output = `${ir.stdout || ''}\n${ir.stderr || ''}`.slice(-4000); continue; }
      } else if ((p.plan.unit || p.plan.web) && p.deps.length && !fs.existsSync(path.join(root, p.dir, 'node_modules'))) {
        result.missing = [...new Set([...(result.missing || []), `node_modules (${p.dir || '.'}: npm ci)`])];
        result.notes.push(`no-node-modules:${p.dir || '.'}`);
        continue;
      }
      if (p.plan.unit) {
        progress('tests.run');
        const r = await runScript(copy, p.dir, p.plan.unit, Object.assign({}, opts, { read }), true);
        if (r.cancelled) { result.notes.push('cancelled'); return result; }
        if (r.timedOut) result.notes.push('timeout');
        const miss = missingModules(r.output);
        if (miss.length) result.missing = [...new Set([...(result.missing || []), ...miss])];
        info.ran.push(p.plan.unit);
        add(r);
        if (!r.parsed.summary) result.output = r.output;
        else if (r.parsed.summary.failed > 0) result.output = r.output;
        if (r.files) { covered = true; all.files.push(...r.files.filter((f) => !all.files.some((x) => x.file === f.file))); }
      }
      if (p.plan.web) {
        const safe = stubsPointerLock(files, read, p.dir) && headlessConfig(files, read, p.dir);
        if (!deep.full) info.web = `${p.plan.web} (full)`;
        else if (!safe) { result.playwright = 'blocked'; info.web = `${p.plan.web} (blocked)`; } else {
          progress('tests.web');
          const r = await runScript(copy, p.dir, p.plan.web, Object.assign({}, opts, { read, env: { PWTEST_WORKERS: '1' } }), false);
          info.ran.push(p.plan.web);
          add(r);
          if (r.parsed.flaky) result.flakyCount = (result.flakyCount || 0) + r.parsed.flaky;
          if (r.parsed.summary && r.parsed.summary.failed > 0) result.output = r.output;
        }
      }
      if (p.plan.app) {
        result.electron = 'never';
        if (!p.plan.unit && !p.plan.web && !result.notes.includes('electron-never')) result.notes.push('electron-never');
      }
    }
    result.ran = ran;
    result.summary = ran ? all.summary : null;
    result.tests = all.tests;
    result.slow = all.tests.filter((t) => t.time >= 5).sort((a, b) => b.time - a.time).slice(0, 10).map((t) => ({ name: t.name, time: Math.round(t.time * 10) / 10 }));
    if (covered) {
      result.files = all.files;
      result.coverage = common.coverageSummary(all.files);
    } else if (ran) result.notes.push('no-coverage');
    const mutate = common.mutateScript(files, 'js') || common.mutateScript(files, 'cjs') || common.mutateScript(files, 'mjs');
    if (deep.mutants && mutate) {
      progress('tests.mutants');
      const r = await (opts.runAsync || runAsync)(process.execPath, [mutate], { cwd: copy.dir, timeout: opts.mutantTimeout || 90 * 60000, signal: opts.signal });
      result.mutants = Object.assign(common.parseMutants(`${r.stdout}\n${r.stderr}`) || { caught: null, total: null }, { script: mutate });
    }
    return result;
  } finally {
    common.removeTmp(copy.base);
  }
}

module.exports = { analyze, missingModules, packages, plan, withoutPaths, parseOutput, parseIstanbul, stubsPointerLock, headlessConfig, C8 };
