'use strict';
// Прогон тестов C# (этап 4): dotnet test во временной копии (bin и obj не копируются,
// сборка с нуля в копии), итоги из TRX, покрытие по ветвям - coverlet (XPlat Code
// Coverage), если пакет coverlet.collector подключён к тестовому проекту. Сам ProjectScore
// пакеты в проект не добавляет: нет coverlet - «покрытие не меряется».

const fs = require('fs');
const path = require('path');
const { runAsync } = require('../run');
const common = require('./common');
const { settle } = require('./notes');
const csStatic = require('./csharp');

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : null;
}

// TRX: итоги и упавшие/долгие тесты.
function parseTrx(xml) {
  const c = xml.match(/<Counters\b[^>]*>/);
  if (!c) return { summary: null, tests: [] };
  const n = (k) => Number(attr(c[0], k)) || 0;
  const tests = [];
  for (const m of xml.matchAll(/<UnitTestResult\b[^>]*>/g)) {
    const d = (attr(m[0], 'duration') || '0:0:0').split(':').map(Number);
    const time = d.length === 3 ? d[0] * 3600 + d[1] * 60 + d[2] : 0;
    const outcome = attr(m[0], 'outcome');
    tests.push({ name: attr(m[0], 'testName') || '?', time, status: outcome === 'Passed' ? 'passed' : outcome === 'Failed' ? 'failed' : 'skipped' });
  }
  const total = n('total');
  const failed = n('failed') + n('error') + n('timeout') + n('aborted');
  const passed = n('passed');
  // Время прогона - по Times start/finish (сумма длительностей больше настоящего времени: ревью 30.10, В3).
  const tm = xml.match(/<Times\b[^>]*>/);
  const span = tm ? (Date.parse(attr(tm[0], 'finish')) - Date.parse(attr(tm[0], 'start'))) / 1000 : NaN;
  const time = Number.isFinite(span) && span >= 0 ? span : tests.reduce((a, t) => a + t.time, 0);
  return { summary: { total, passed, failed, skipped: Math.max(0, total - passed - failed), time: Math.round(time * 100) / 100 }, tests };
}

// Cobertura (coverlet): по файлам строки и ветви из condition-coverage="50% (1/2)".
function parseCobertura(xml, root, read) {
  const byFile = new Map();
  for (const cls of xml.matchAll(/<class\b([^>]*)>([\s\S]*?)<\/class>/g)) {
    const file = attr(` ${cls[1]}`, 'filename');
    if (!file) continue;
    let rel = path.isAbsolute(file) ? path.relative(root, file) : file;
    rel = rel.replace(/\\/g, '/');
    if (rel.startsWith('..') || /(^|\/)(obj|bin)\//.test(rel) || /tests?\//i.test(rel)) continue;
    const f = byFile.get(rel) || { hits: new Map(), partial: new Set(), bc: 0, bt: 0, seenBranch: new Set() };
    for (const ln of cls[2].matchAll(/<line\b[^>]*>/g)) {
      const num = Number(attr(ln[0], 'number'));
      const hits = Number(attr(ln[0], 'hits')) || 0;
      f.hits.set(num, Math.max(f.hits.get(num) || 0, hits));
      const cc = (attr(ln[0], 'condition-coverage') || '').match(/\((\d+)\/(\d+)\)/);
      if (cc && !f.seenBranch.has(num)) {
        f.seenBranch.add(num);
        f.bc += Number(cc[1]);
        f.bt += Number(cc[2]);
        if (Number(cc[1]) < Number(cc[2]) && hits > 0) f.partial.add(num);
      }
    }
    byFile.set(rel, f);
  }
  const out = [];
  for (const [rel, f] of byFile) {
    if (f.hits.size === 0) continue;
    const covered = [...f.hits].filter(([, h]) => h > 0).map(([n]) => n).sort((a, b) => a - b);
    const missing = [...f.hits].filter(([, h]) => h === 0).map(([n]) => n).sort((a, b) => a - b);
    const cls = common.classify(rel, read(rel));
    out.push({ file: rel, lines: { covered: covered.length, total: f.hits.size }, branches: { covered: f.bc, total: f.bt }, missing, covered, partial: [...f.partial].sort((a, b) => a - b), ui: cls.ui || /\.xaml\.cs$|Window|View\.cs$/.test(rel), core: cls.core });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

function findFiles(dir, re, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) findFiles(p, re, out);
    else if (re.test(e.name)) out.push(p);
  }
  return out;
}

// Что запускать: решение .sln в корне, иначе тестовые .csproj.
function target(files) {
  const sln = files.filter((f) => f.endsWith('.sln') && !f.includes('/'));
  if (sln.length) return sln[0];
  const projs = files.filter((f) => /tests?[^/]*\.csproj$/i.test(f) || (/\.csproj$/.test(f) && /tests?\//i.test(f)));
  return projs[0] || null;
}

// opts: { files, read, signal, onProgress, runAsync, timeout }
async function analyze(root, opts = {}) {
  const { files, read } = opts;
  const tf = csStatic.testFiles(files);
  const result = { lang: 'csharp', found: tf.length > 0 && files.some((f) => f.endsWith('.csproj')), testFiles: tf.length, notes: [] };
  if (!result.found) return result;
  const tgt = target(files);
  if (!tgt) { result.notes.push('no-test-project'); result.found = false; return result; }
  result.coverlet = files.filter((f) => f.endsWith('.csproj')).some((f) => /coverlet\.collector/i.test(read(f) || ''));
  const run = opts.runAsync || runAsync;
  const progress = opts.onProgress || (() => {});
  const copy = common.copyProject(root, { linkNodeModules: false });
  try {
    const out = path.join(copy.base, 'results');
    const args = ['test', tgt, '--nologo', '--results-directory', out, '--logger', 'trx;LogFileName=projectscore.trx'];
    if (result.coverlet) args.push('--collect:XPlat Code Coverage');
    progress('tests.run');
    const env = Object.assign({}, process.env, { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', PROJECTSCORE_RUN: '1' });
    const r = await run('dotnet', args, { cwd: copy.dir, env, timeout: opts.timeout || 40 * 60000, signal: opts.signal });
    if (r.error) { result.notes.push('no-dotnet'); return result; }
    if (r.cancelled) { result.notes.push('cancelled'); return result; }
    if (r.timedOut) result.notes.push(`timeout:${Math.round((opts.timeout || 40 * 60000) / 60000)}`);
    const trx = findFiles(out, /\.trx$/i)[0];
    const parsed = trx ? parseTrx(fs.readFileSync(trx, 'utf8')) : { summary: null, tests: [] };
    result.ran = !!parsed.summary;
    result.summary = parsed.summary;
    result.tests = parsed.tests;
    // Предупреждения сборки (для раздела «Код»): одно место - одно предупреждение.
    const warn = new Map();
    for (const m of String(r.stdout).matchAll(/^\s*(.+?\(\d+,\d+\)):\s+warning\s+([A-Z]+\d+)/gm)) warn.set(`${m[1]}|${m[2]}`, m[2]);
    result.warnings = warn.size;
    result.warningCodes = [...warn.values()];
    result.slow = parsed.tests.filter((t) => t.time >= 5).sort((a, b) => b.time - a.time).slice(0, 10).map((t) => ({ name: t.name, time: Math.round(t.time * 10) / 10 }));
    if (!result.ran || (parsed.summary && parsed.summary.failed > 0)) result.output = `${r.stdout}\n${r.stderr}`.slice(-4000);
    if (!result.ran && /error\s+(CS|MSB|NU)\d+/.test(r.stdout)) result.notes.push('build-failed');
    const cob = findFiles(out, /coverage\.cobertura\.xml$/i);
    if (cob.length) {
      const all = [];
      for (const f of cob) for (const x of parseCobertura(fs.readFileSync(f, 'utf8'), copy.dir, read)) if (!all.some((y) => y.file === x.file)) all.push(x);
      // Пустой отчёт (0 классов): coverlet не смог инструментировать сборку (WPF) - заметка, а не тихое «-» (Б4).
      if (all.length) {
        result.files = all;
        result.coverage = common.coverageSummary(all);
      } else if (result.ran) result.notes.push('coverlet-empty');
    } else if (result.ran) result.notes.push('no-coverage');
    return settle(result);
  } finally {
    common.removeTmp(copy.base);
  }
}

module.exports = { analyze, parseTrx, parseCobertura, target };
