'use strict';
// Законы этапа 9: сильные и слабые стороны, история, отчёт файлом, рейтинг «все мои»,
// ввод ссылкой и ZIP (с подтверждением запуска), доступ с телефона (правило брандмауэра в
// тестах НИКОГДА не ставится - подделка), галочки скилла project-cycle.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');
const fc = require('fast-check');
const { scoreProject } = require('../../src/core/report');
const summary = require('../../src/core/summary');
const history = require('../../src/core/history');
const exporter = require('../../src/core/export');
const rating = require('../../src/core/rating');
const importer = require('../../src/core/importer');
const lan = require('../../src/core/lan');
const { start } = require('../../src/server/server');
const { QUIET, FIXTURES, fixtureRepo, tmpDir, rm, writeFiles, git } = require('./helpers');

function request(port, { method = 'GET', url = '/', headers = {}, body = null, host } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: Object.assign({ Host: host || `127.0.0.1:${port}` }, headers) }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

const json = { 'Content-Type': 'application/json' };
async function waitJob(port, id) {
  for (let i = 0; i < 300; i++) {
    const j = (await request(port, { url: `/api/jobs/${id}` })).json;
    if (['done', 'failed', 'cancelled'].includes(j.status)) return j;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job timeout');
}

// ---- ревью 30.10, Б19 (ответ Алексея «1»): «проверено N из M»; мало проверено - не сильная сторона и не в рейтинге ----
const fmt = require('../../src/core/format');
const chk = (st) => st.map((x, i) => ({ id: 'c' + i, status: x }));
test('Б19: checked counts only needed checks (na out); well checked only when more than half done', () => {
  assert.deepStrictEqual(fmt.checkedOf(chk(['ok', 'skip', 'skip', 'skip', 'skip'])), { done: 1, total: 5 });
  assert.deepStrictEqual(fmt.checkedOf(chk(['ok', 'fail', 'na', 'na', 'skip'])), { done: 2, total: 3 });
  assert.deepStrictEqual(fmt.checkedOf([]), { done: 0, total: 0 });
  const sec = (st) => ({ score: 100, checked: fmt.checkedOf(chk(st)) });
  assert.strictEqual(fmt.wellChecked(sec(['ok', 'skip', 'skip', 'skip', 'skip'])), false, '1 из 5');
  assert.strictEqual(fmt.wellChecked(sec(['ok', 'ok', 'skip', 'skip'])), false, 'ровно половина - мало');
  assert.strictEqual(fmt.wellChecked(sec(['ok', 'ok', 'fail', 'skip', 'skip'])), true, '3 из 5');
  assert.strictEqual(fmt.wellChecked(sec(['na', 'na'])), false, 'нечего проверять');
  assert.strictEqual(fmt.wellChecked({ score: 80 }), true, 'старый отчёт без checked - как раньше');
  assert.strictEqual(fmt.wellChecked({ score: null }), false);
  assert.strictEqual(fmt.wellChecked(null), null);
  fc.assert(fc.property(fc.array(fc.constantFrom('ok', 'fail', 'skip', 'na'), { maxLength: 12 }), (st) => {
    const c = fmt.checkedOf(chk(st));
    return c.done <= c.total && c.total === st.filter((x) => x !== 'na').length
      && fmt.wellChecked({ score: 1, checked: c }) === (c.total > 0 && 2 * c.done > c.total);
  }), { numRuns: 200, seed: 19 });
  // каждый раздел настоящего отчёта знает, сколько проверено
  const rep = scoreProject(path.join(FIXTURES, 'version-mismatch'), { ...QUIET });
  for (const x of rep.sections) assert.ok(x.checked && x.checked.done <= x.checked.total, x.id);
});

test('Б19: 100 by one check of five is not a strength; a well checked 90 is', () => {
  const sect = (id, score, st) => ({ id, score, weight: 10, checks: chk(st).map((c) => Object.assign(c, { name: { ru: 'Проверка ' + c.id, en: 'Check ' + c.id } })), findings: [], lost: {}, checked: fmt.checkedOf(chk(st)) });
  const rep = { sections: [sect('look', 100, ['ok', 'skip', 'skip', 'skip', 'skip']), sect('docs', 90, ['ok', 'ok', 'ok', 'skip'])] };
  const s = summary.strengths(rep);
  assert.deepStrictEqual(s.map((x) => x.section), ['docs']);
});

test('Б19: rating row - weakly checked sections are null and out of its overall; Models get their own column', () => {
  const sect = (id, weight, score, done, total) => ({ id, weight, score, checks: [], findings: [], lost: {}, checked: { done, total } });
  const rep = {
    sections: [sect('tests', 35, 60, 4, 5), sect('look', 10, 100, 1, 5), sect('build', 10, 100, 0, 4), sect('code', 20, 80, 3, 3)],
    overall: { score: 77, checkedWeight: 75 },
    extras: { models: { weight: 10, score: 40 } },
    counts: {},
  };
  const r = rating.row({ path: '/p', rel: 'p', name: 'p', title: 'P', group: 'Apps' }, rep);
  assert.deepStrictEqual(r.sections, { tests: 60, look: null, build: null, code: 80 });
  assert.deepStrictEqual(r.checked, { tests: [4, 5], look: [1, 5], build: [0, 4], code: [3, 3] });
  assert.strictEqual(r.models, 40);
  assert.strictEqual(r.overall, Math.round((60 * 35 + 80 * 20 + 40 * 10) / 65), 'только толком проверенное + модели');
  assert.strictEqual(r.checkedWeight, 65);
  assert.strictEqual(r.overallAll, 77, 'общий балл проекта как в его отчёте - рядом');
  const noModels = rating.row({ path: '/p' }, Object.assign({}, rep, { extras: { models: { weight: 0, score: 40 } } }));
  assert.strictEqual(noModels.models, null);
  assert.strictEqual(noModels.overall, Math.round((60 * 35 + 80 * 20) / 55));
});

test('summary: strengths from high sections, weaknesses from A and B findings, points lost add up', () => {
  const rep = scoreProject(path.join(FIXTURES, 'version-mismatch'), { ...QUIET });
  const s = rep.summary;
  assert.ok(s.weaknesses.length >= 1 && s.weaknesses.length <= 5);
  assert.ok(s.weaknesses.every((w) => w.level === 'A' || w.level === 'B' || s.weaknesses.length <= 3));
  assert.strictEqual(s.weaknesses[0].level, 'A');
  assert.ok(s.strengths.every((x) => x.score >= 85) && s.strengths.length <= 5);
  for (const l of s.lost) {
    const sec = rep.sections.find((x) => x.id === l.section);
    assert.strictEqual(100 - Math.min(100, l.total), sec.score, `${l.section}: score = 100 - lost`);
  }
});

test('law: weaknesses never repeat a rule and never outnumber five', () => {
  fc.assert(fc.property(fc.array(fc.record({ level: fc.constantFrom('A', 'B', 'V'), rule: fc.constantFrom('r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7') }), { maxLength: 30 }), (fs2) => {
    const rep = { sections: [{ id: 'code', score: 50, weight: 20, checks: [], lost: {}, findings: fs2.map((f) => ({ level: f.level, rule: f.rule, text: { ru: { title: f.rule }, en: { title: f.rule } } })) }] };
    const w = summary.weaknesses(rep);
    assert.ok(w.length <= 5);
    assert.strictEqual(new Set(w.map((x) => x.rule)).size, w.length);
  }), { numRuns: 100, seed: 41 });
});

test('history: every score is appended, broken lines skipped, slug stable per path', () => {
  const data = tmpDir('ps-hist-');
  try {
    const opts = { dataDir: data };
    const a = scoreProject(path.join(FIXTURES, 'good'), { ...QUIET });
    history.save(a, opts);
    history.save(Object.assign({}, a, { date: '2026-10-26T00:00:00.000Z' }), opts);
    const file = path.join(data, 'history', `${history.slug(a.project.path)}.jsonl`);
    fs.appendFileSync(file, '{broken\n');
    const list = history.load(a.project.path, opts);
    assert.strictEqual(list.length, 2);
    assert.strictEqual(list[0].overall, a.overall.score);
    assert.strictEqual(list[0].version, '1.2.0');
    assert.deepStrictEqual(Object.keys(list[0].sections).sort(), a.sections.map((s) => s.id).sort());
    assert.strictEqual(history.slug(a.project.path), history.slug(a.project.path.toUpperCase()));
    assert.deepStrictEqual(history.load(path.join(data, 'none'), opts), []);
  } finally { rm(data); }
});

test('report file: Markdown and HTML in the reports folder, both languages, escaped, no scripts', () => {
  const data = tmpDir('ps-exp-');
  try {
    const rep = scoreProject(path.join(FIXTURES, 'version-mismatch'), { ...QUIET });
    rep.project.name = 'Name <script>';
    const ru = exporter.save(rep, { dataDir: data, lang: 'ru' });
    const en = exporter.save(rep, { dataDir: data, lang: 'en' });
    for (const f of [ru.md, ru.html, en.md, en.html]) assert.ok(f.startsWith(path.join(data, 'reports')) && fs.existsSync(f));
    const md = fs.readFileSync(ru.md, 'utf8');
    assert.match(md, /Общий балл/);
    assert.match(md, /Версия в установщике 1\.2\.0/);
    const html = fs.readFileSync(en.html, 'utf8');
    assert.match(html, /Overall/);
    assert.ok(!/<script/i.test(html), 'no scripts and the name is escaped');
    assert.match(html, /Name &lt;script&gt;/);
  } finally { rm(data); }
});

test('rating: every project once, languages, cancel stops; last rating is saved', async () => {
  const root = tmpDir('ps-rate-');
  const data = tmpDir('ps-rate-data-');
  try {
    const projects = path.join(root, 'Projects');
    fixtureRepo('good', [], path.join(projects, 'Apps', 'A'));
    fixtureRepo('dash', [], path.join(projects, 'Apps', 'B'));
    writeFiles(path.join(projects, 'Apps', 'B'), { 'src/x.py': 'def f():\n    return 1\n' });
    git(path.join(projects, 'Apps', 'B'), 'add', '-A');
    git(path.join(projects, 'Apps', 'B'), 'commit', '-qm', 'code');
    const settings = { ...QUIET, projectsRoot: projects, owners: [], skip: [], dataDir: data };
    const steps = [];
    const r = await rating.rateAll(settings, { progress: (s, x) => steps.push(x.i) });
    assert.deepStrictEqual(r.rows.map((x) => x.name).sort(), ['A', 'B']);
    assert.deepStrictEqual(steps, [1, 2]);
    assert.deepStrictEqual(r.rows.find((x) => x.name === 'B').langs, ['Python']);
    assert.strictEqual(rating.lastRating(settings).rows.length, 2);
    assert.strictEqual(history.load(path.join(projects, 'Apps', 'A'), settings).length, 1);
    const ac = new AbortController();
    ac.abort();
    const c = await rating.rateAll(settings, { signal: ac.signal });
    assert.strictEqual(c.cancelled, true);
    assert.strictEqual(c.rows.length, 0);
    const bad = await rating.rateAll(settings, { score: () => { throw new Error('boom'); }, saveHistory: false });
    assert.strictEqual(bad.errors.length, 2);
    // полный прогон (ответ Алексея 26.10: «тесты всех ночью по одной кнопке»): оценка может быть асинхронной
    // (deepScore), у строки - время, итог отдельно от быстрого и быстрый не затирает
    const quickRows = rating.lastRating(settings).rows.length;
    const full = await rating.rateAll(settings, {
      full: true, saveHistory: false,
      score: async (dir) => scoreProject(dir, { ...settings, quick: true }),
    });
    assert.strictEqual(full.full, true);
    assert.strictEqual(full.rows.length, 2);
    assert.ok(full.rows.every((x) => Number.isInteger(x.seconds) && x.seconds >= 0));
    assert.strictEqual(rating.lastRating(settings, true).rows.length, 2);
    assert.strictEqual(rating.lastRating(settings).rows.length, quickRows);
    assert.notStrictEqual(rating.ratingFile(settings, true), rating.ratingFile(settings));
  } finally { rm(root); rm(data); }
});

test('rating: branch coverage and mutants go from the deep report (tests section runs) to the rating file; not measured - null, not 0; worst language counts', async () => {
  const root = tmpDir('ps-rate-cov-');
  const data = tmpDir('ps-rate-cov-data-');
  try {
    const projects = path.join(root, 'Projects');
    for (const n of ['A', 'B', 'C']) fixtureRepo('good', [], path.join(projects, 'Apps', n));
    const settings = { ...QUIET, projectsRoot: projects, owners: [], skip: [], dataDir: data };
    const { slimRun } = require('../../src/core/analyzers/tests');
    const runsOf = {
      A: [slimRun({ lang: 'python', ran: true, coverage: { core: { branches: 93.4 }, all: { branches: 85 }, coreFound: true }, mutants: { total: 12, caught: 11 } }),
        slimRun({ lang: 'js', ran: true, coverage: { core: { branches: 91 }, all: { branches: 79.5 }, coreFound: true } })],
      B: [slimRun({ lang: 'python', ran: true, mutants: { total: null, caught: 0 } })],
      C: [],
    };
    const full = await rating.rateAll(settings, {
      full: true, saveHistory: false,
      score: async (dir) => {
        const rep = scoreProject(dir, { ...settings, quick: true });
        const t = rep.sections.find((s) => s.id === 'tests');
        const runs = runsOf[path.basename(dir)];
        if (runs.length) t.runs = runs; else delete t.runs;
        return rep;
      },
    });
    const by = Object.fromEntries(full.rows.map((x) => [x.name, x]));
    assert.deepStrictEqual(by.A.cover, { core: 91, all: 79.5 }, 'худший язык');
    assert.deepStrictEqual(by.A.mutants, { total: 12, caught: 11 });
    assert.strictEqual(by.B.cover, null); assert.strictEqual(by.B.mutants, null, 'итог мутантов не прочитан - не замер');
    assert.strictEqual(by.C.cover, null); assert.strictEqual(by.C.mutants, null);
    const saved = JSON.parse(fs.readFileSync(rating.ratingFile(settings, true), 'utf8'));
    assert.deepStrictEqual(saved.rows.map((x) => [x.name, x.cover, x.mutants]).sort(), [['A', { core: 91, all: 79.5 }, { total: 12, caught: 11 }], ['B', null, null], ['C', null, null]]);
    assert.ok(saved.rows.every((x) => 'cover' in x && 'mutants' in x), 'поля есть всегда (null), бот отличает «не мерили»');
    assert.deepStrictEqual(rating.testFacts({ sections: [{ id: 'tests', runs: [slimRun({ coverage: { core: { branches: null }, all: { branches: 70 } } })] }] }).cover, { core: null, all: 70 });
    assert.deepStrictEqual(rating.testFacts({ sections: [] }), { cover: null, mutants: null });
  } finally { rm(root); rm(data); }
});

test('import by link: only http(s) and ssh, file:// and options refused; clone goes to a temp folder', async () => {
  for (const u of ['file:///c/x', '-upload-pack=evil', 'ext::sh -c x', 'C:\\repo']) {
    await assert.rejects(importer.cloneRepo(u, {}), (e) => e.code === 'EBADURL');
  }
  const imports = tmpDir('ps-imp-');
  try {
    let seen = null;
    const fake = async (cmd, args) => { seen = args; fs.mkdirSync(args[args.length - 1], { recursive: true }); return { code: 0 }; };
    const dir = await importer.cloneRepo('https://example.invalid/me/Repo.git', { importsDir: imports, runAsync: fake });
    assert.ok(dir.startsWith(imports) && path.basename(dir) === 'Repo');
    assert.ok(seen.includes('protocol.file.allow=never') && seen.includes('--depth') && seen.includes('--'));
    await assert.rejects(importer.cloneRepo('https://example.invalid/me/Repo.git', { importsDir: imports, runAsync: async () => ({ code: 128, stderr: 'fatal: no' }) }), (e) => e.code === 'ECLONE');
  } finally { rm(imports); }
});

test('import ZIP: a real archive is unpacked into a temp folder; not a zip - refused', async () => {
  const src = tmpDir('ps-zip-src-');
  const imports = tmpDir('ps-zip-');
  try {
    writeFiles(src, { 'MyApp/README.md': '# My app\n', 'MyApp/main.py': 'print(1)\n' });
    const zip = path.join(src, 'MyApp.zip');
    const r = spawnSync(importer.tarExe(), ['-a', '-c', '-f', zip, '-C', src, 'MyApp'], { windowsHide: true });
    assert.strictEqual(r.status, 0, String(r.stderr));
    const dir = await importer.extractZip(fs.readFileSync(zip), 'MyApp.zip', { importsDir: imports });
    assert.strictEqual(path.basename(dir), 'MyApp', 'a single top folder is the project');
    assert.ok(fs.existsSync(path.join(dir, 'main.py')));
    assert.ok(importer.insideAll(path.dirname(dir)));
    // Ссылка (junction) внутри распакованного - отказ: через неё можно выйти из папки.
    fs.symlinkSync(src, path.join(dir, 'escape'), 'junction');
    assert.strictEqual(importer.insideAll(path.dirname(dir)), false);
    fs.unlinkSync(path.join(dir, 'escape'));
    await assert.rejects(importer.extractZip(Buffer.from('not a zip'), 'x.zip', { importsDir: imports }), (e) => e.code === 'ENOTZIP');
  } finally { rm(src); rm(imports); }
});

test('phone access: firewall command shape; the rule is never added in tests (fake run)', () => {
  const [cmd, args] = lan.firewallCommand('open', 4777);
  assert.strictEqual(cmd, 'powershell');
  assert.match(args.join(' '), /Start-Process -FilePath netsh -ArgumentList 'advfirewall firewall add rule name=ProjectScore dir=in action=allow protocol=TCP localport=4777 profile=private' -Verb RunAs/);
  assert.match(lan.firewallCommand('close', 4777)[1].join(' '), /delete rule name=ProjectScore/);
  assert.throws(() => lan.firewallCommand('open', 70000));
  const calls = [];
  assert.strictEqual(lan.firewall('open', 4777, { run: (c, a) => { calls.push(a.join(' ')); return { code: 0 }; } }).ok, true);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(lan.lanAddress({ eth: [{ family: 'IPv4', internal: false, address: '10.0.0.7' }], lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }] }), '10.0.0.7');
  assert.strictEqual(lan.lanAddress({ x: [{ family: 'IPv4', internal: false, address: '8.8.8.8' }] }), null);
  assert.ok(lan.newKey().length >= 16);
  const d = tmpDir();
  try {
    fs.writeFileSync(path.join(d, 'settings.json'), '{"port": 5000}');
    lan.saveSettings({ lan: true }, { dir: d });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8')), { port: 5000, lan: true });
  } finally { rm(d); }
});

test('server: history, export, report file, rating job, ZIP import needs a confirm to run tests, phone access with a key', async () => {
  const root = tmpDir('ps-srv9-');
  const data = tmpDir('ps-srv9-data-');
  const fw = [];
  const settings = { ...QUIET, port: 0, projectsRoot: path.join(root, 'Projects'), owners: [], skip: [], dataDir: data, importsDir: path.join(root, 'imports'), lanHost: '127.0.0.2', lanRun: (c, a) => { fw.push(a.join(' ')); return { code: 0 }; } };
  fixtureRepo('good', [], path.join(root, 'Projects', 'Apps', 'Good'));
  const server = await start(settings);
  const port = server.address().port;
  try {
    const dir = path.join(root, 'Projects', 'Apps', 'Good');
    assert.strictEqual((await request(port, { method: 'POST', url: '/api/export', headers: json, body: JSON.stringify({ path: dir }) })).status, 404, 'score first');
    await request(port, { method: 'POST', url: '/api/score', headers: json, body: JSON.stringify({ path: dir }) });
    const h = await request(port, { url: `/api/history?path=${encodeURIComponent(dir)}` });
    assert.strictEqual(h.json.length, 1);
    assert.strictEqual((await request(port, { url: '/api/history' })).status, 400);
    const ex = await request(port, { method: 'POST', url: '/api/export', headers: json, body: JSON.stringify({ path: dir, lang: 'en' }) });
    assert.strictEqual(ex.status, 200);
    const f = await request(port, { url: `/api/report-file?file=${encodeURIComponent(ex.json.html)}` });
    assert.match(f.text, /ProjectScore report/);
    assert.strictEqual((await request(port, { url: `/api/report-file?file=${encodeURIComponent(path.join(dir, 'README.md'))}` })).status, 403);
    const rj = await request(port, { method: 'POST', url: '/api/rate-all', headers: json, body: '{}' });
    const done = await waitJob(port, rj.json.id);
    assert.strictEqual(done.result.rows.length, 1);
    assert.strictEqual((await request(port, { url: '/api/rating' })).json.rows.length, 1);
    // ZIP: распаковка, оценка можно, прогон тестов - только с confirm.
    const src = tmpDir('ps-srv9-zip-');
    writeFiles(src, { 'Z/main.py': 'print(1)\n' });
    spawnSync(importer.tarExe(), ['-a', '-c', '-f', path.join(src, 'Z.zip'), '-C', src, 'Z'], { windowsHide: true });
    const up = await request(port, { method: 'POST', url: '/api/import-zip?name=Z.zip', headers: { 'Content-Type': 'application/zip' }, body: fs.readFileSync(path.join(src, 'Z.zip')) });
    assert.strictEqual(up.status, 200);
    assert.strictEqual(up.json.untrusted, true);
    assert.strictEqual((await request(port, { method: 'POST', url: '/api/import-zip', headers: { 'Content-Type': 'application/zip' }, body: 'nope' })).status, 400);
    assert.strictEqual((await request(port, { method: 'POST', url: '/api/import-zip', headers: json, body: '{}' })).status, 415);
    const noConfirm = await request(port, { method: 'POST', url: '/api/deep', headers: json, body: JSON.stringify({ path: up.json.path }) });
    assert.strictEqual(noConfirm.status, 409);
    const yes = await request(port, { method: 'POST', url: '/api/deep', headers: json, body: JSON.stringify({ path: up.json.path, confirm: true, parts: { tests: false } }) });
    assert.strictEqual(yes.status, 202);
    await waitJob(port, yes.json.id);
    rm(src);
    assert.strictEqual((await request(port, { method: 'POST', url: '/api/import', headers: json, body: '{"url":"file:///x"}' })).status, 400);
    // Телефон: правило (подделка), второй адрес, ключ обязателен.
    const on = await request(port, { method: 'POST', url: '/api/lan', headers: json, body: '{"enable":true}' });
    assert.strictEqual(on.status, 200, JSON.stringify(on.json));
    assert.match(fw[0], /add rule/);
    const key = on.json.url.split('key=')[1];
    const st = (await request(port, { url: '/api/state' })).json;
    assert.strictEqual(st.lan.enabled, true);
    const lanHost = `127.0.0.2:${port}`;
    const viaLan = (url, headers = {}) => new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.2', port, path: url, headers: Object.assign({ Host: lanHost }, headers) }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', () => resolve(-1));
      req.end();
    });
    assert.strictEqual(await viaLan('/api/state'), 401, 'no key');
    assert.strictEqual(await viaLan('/api/state', { 'X-PS-Key': key }), 200);
    assert.strictEqual(await viaLan(`/api/projects?key=${key}`), 200);
    assert.strictEqual(await viaLan('/'), 200, 'the page itself loads, the key comes from the link');
    const off = await request(port, { method: 'POST', url: '/api/lan', headers: json, body: '{"enable":false}' });
    assert.strictEqual(off.json.closed, true);
    assert.match(fw[1], /delete rule/);
    assert.strictEqual((await request(port, { url: '/api/state' })).json.lan.enabled, false);
  } finally {
    await new Promise((r) => server.close(r));
    rm(root); rm(data);
  }
});

test('project-cycle checklist: laws, coverage report, CI threshold, invisible windows, README version', () => {
  const d = tmpDir('ps-cycle-');
  try {
    writeFiles(d, {
      'package.json': '{"name":"x","version":"2.0.0","scripts":{"test:cov":"c8 --branches 90"}}',
      'README.md': '# X 2.0.0\n', 'CHANGELOG.md': '# Changelog\n\n## 2.0.0\n',
      '.gitea/workflows/ci.yml': 'run: npm run test:cov\n',
      'coverage/coverage-summary.json': '{}',
      'tests/a.test.js': "const fc = require('fast-check');\ntest('law', () => { fc.assert(fc.property(fc.nat(), () => true)); });\ntest('broken settings file does not crash', () => { assert.ok(1); });\nfor (let i = 0; i < 20; i++) { start(); }\n",
      'index.html': '<html><body>x</body></html>',
      'playwright.config.js': 'module.exports = { use: { headless: true } };',
    });
    const rep = scoreProject(d, { ...QUIET });
    const st = (id) => rep.extras.cycle.checks.find((c) => c.id === id).status;
    for (const id of ['cLaws', 'cCoverageReport', 'cCiThreshold', 'cLaunches', 'cBrokenSettings', 'cInvisible', 'cReadme', 'cChangelog']) assert.strictEqual(st(id), 'ok', id);
    assert.strictEqual(st('cCore90'), 'skip');
    writeFiles(d, { 'README.md': '# X 1.0.0\n', 'playwright.config.js': 'use: { headless: false }', '.gitea/workflows/ci.yml': 'run: npm test\n' });
    const r2 = scoreProject(d, { ...QUIET });
    assert.strictEqual(r2.extras.cycle.checks.find((c) => c.id === 'cCiThreshold').status, 'fail');
    assert.strictEqual(r2.extras.cycle.checks.find((c) => c.id === 'cReadme').status, 'fail');
    assert.strictEqual(r2.extras.cycle.checks.find((c) => c.id === 'cInvisible').status, 'fail');
  } finally { rm(d); }
});

test('edge cases: empty report sections, broken zip body, broken settings file, project without code, no-tests cycle', async () => {
  const rep = scoreProject(path.join(FIXTURES, 'good'), { ...QUIET });
  rep.summary = { strengths: [], weaknesses: [], lost: [] };
  for (const s of rep.sections) s.findings = [];
  rep.extras = {};
  const md = exporter.toMarkdown(rep, 'en');
  assert.ok(!/## Strengths/.test(md));
  assert.match(exporter.toHtml(rep, 'ru'), /Замечаний нет/);
  const imports = tmpDir('ps-badzip-');
  try {
    const fake = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 7)]);
    await assert.rejects(importer.extractZip(fake, 'x.zip', { importsDir: imports }), (e) => e.code === 'EUNZIP');
  } finally { rm(imports); }
  const d = tmpDir();
  try {
    fs.writeFileSync(path.join(d, 'settings.json'), '[1,2]');
    lan.saveSettings({ lan: false }, { dir: d });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8')), { lan: false });
    fs.writeFileSync(path.join(d, 'settings.json'), '{broken');
    lan.saveSettings({ port: 1 }, { dir: d });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8')), { port: 1 });
    assert.ok(typeof lan.lanAddress() === 'string' || lan.lanAddress() === null);
    assert.deepStrictEqual(rating.languages({ sections: [] }), []);
    assert.strictEqual(history.projectVersion(path.join(d, 'none')), null);
    writeFiles(d, { 'lib.py': 'x = 1\n' });
    const r = scoreProject(d, { ...QUIET });
    assert.strictEqual(r.extras.cycle.checks.find((c) => c.id === 'cInvisible').status, 'na');
    assert.strictEqual(r.extras.cycle.checks.find((c) => c.id === 'cReadme').status, 'na');
  } finally { rm(d); }
});

test('report file without a summary and with extras findings; lost points in Markdown', () => {
  const rep = scoreProject(path.join(FIXTURES, 'version-mismatch'), { ...QUIET });
  const md = exporter.toMarkdown(rep, 'ru');
  assert.match(md, /## За что снято/);
  assert.match(md, /## Память проекта \(Без баллов\)/);
  delete rep.summary;
  assert.match(exporter.toMarkdown(rep, 'en'), /## Sections/);
  assert.match(exporter.toHtml(rep, 'en'), /<table>/);
  assert.strictEqual(exporter.num(1.5, 'ru'), '1,5');
  assert.strictEqual(exporter.num(1.5, 'en'), '1.5');
});
