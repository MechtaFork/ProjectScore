// Проверка проверок: нарочно ломаем код в одном месте и ждём, что упадёт нужный тест.
// Мутант, после которого тесты зелёные, - дыра в законах. Файл всегда возвращается назад.
//   node tools/mutate.js            все мутанты
//   node tools/mutate.js docs       только те, где в имени есть «docs»
// Мутант с полем app проверяется законом страницы (Playwright, headless) с отбором -g grep.
// Во время прогона исходники не трогать: мутант пишет прямо в файл.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const T = (name) => `tests/core/${name}.test.js`;

const MUTANTS = [
  // Баллы
  { name: 'score: not checked counted as zero', file: 'src/core/score.js', from: "if (s.score === null || s.score === undefined) continue;", to: "if (s.score === undefined) continue;", test: T('score') },
  { name: 'score: divided by all weights', file: 'src/core/score.js', from: 'score: weight === 0 ? null : Math.round(sum / weight),', to: 'score: weight === 0 ? null : Math.round(sum / total),', test: T('score') },
  { name: 'score: contribution over the weight', file: 'src/core/score.js', from: 'return (section.score * section.weight) / 100;', to: 'return section.score * section.weight / 50;', test: T('score') },
  { name: 'format: no cap per rule', file: 'src/core/format.js', from: '.sort((a, b) => b - a).slice(0, RULE_CAP);', to: '.sort((a, b) => b - a);', test: T('score') },
  { name: 'format: score below zero', file: 'src/core/format.js', from: 'return Math.max(0, 100 - deductions(findings).total);', to: 'return 100 - deductions(findings).total;', test: T('score') },
  { name: 'format: skipped checks count as done', file: 'src/core/format.js', from: "const done = checks.filter((c) => c.status === 'ok' || c.status === 'fail');", to: "const done = checks.filter((c) => c.status !== 'na');", test: T('score') },
  // Оформление
  { name: 'docs: dash counted once per line', file: 'src/core/analyzers/docs.js', from: 'if (n > 0) { count += n; at.push(i + 1); }', to: 'if (n > 0) { count += 1; at.push(i + 1); }', test: T('docs-laws') },
  { name: 'docs: ignore mark not honoured for donations', file: 'src/core/analyzers/docs.js', from: 'const i = ls.findIndex((s) => DONATE_RE.test(s) && !s.includes(IGNORE_MARK));', to: 'const i = ls.findIndex((s) => DONATE_RE.test(s));', test: T('docs-laws') },
  { name: 'docs: FUNDING.yml not checked', file: 'src/core/analyzers/docs.js', from: "found.push(finding('B', 'rules.funding', { file: f }));", to: '', test: T('docs-fixtures') },
  { name: 'docs: Built with position not checked', file: 'src/core/analyzers/docs.js', from: "else if (bw !== all.length - 1) found.push(", to: "else if (false) found.push(", test: T('docs-laws') },
  { name: 'docs: empty line after badges not checked', file: 'src/core/analyzers/docs.js', from: "found.push(finding('B', 'docs.header.blank', { file, line: lastBadge }));", to: '', test: T('docs-fixtures') },
  { name: 'docs: authorship on the badge line missed', file: 'src/core/analyzers/docs.js', from: 'if (authorOnBadgeLine || (next.trim()', to: 'if ((next.trim()', test: T('docs-fixtures') },
  { name: 'docs: badges inside code blocks count', file: 'src/core/analyzers/docs.js', from: "if (/^\\s*(```|~~~)/.test(ls[i])) { fence = !fence; continue; }", to: '', test: T('docs-fixtures') },
  { name: 'docs: language by badge URLs', file: 'src/core/analyzers/docs.js', from: "    .replace(BADGE_RE, ' ')\n", to: '', test: T('docs-laws') },
  { name: 'docs: second README language not asked', file: 'src/core/analyzers/docs.js', from: "out.findings.push(finding('B', 'docs.readme.lang', { file: main,", to: "void (0) && out.findings.push(finding('B', 'docs.readme.lang', { file: main,", test: T('docs-fixtures') },
  { name: 'docs: badge split not checked', file: 'src/core/analyzers/docs.js', from: 'if (badgeLines.length > 1) {', to: 'if (badgeLines.length > 9) {', test: T('docs-laws') },
  { name: 'docs: status badge not checked', file: 'src/core/analyzers/docs.js', from: "if (!all.some(isStatus)) found.push(", to: "if (false) found.push(", test: T('docs-fixtures') },
  { name: 'docs: license file not checked', file: 'src/core/analyzers/docs.js', from: 'return files.some((f) => /^licen[cs]e(\\.(md|txt))?$/i.test(f));', to: 'return true;', test: T('docs-fixtures') },
  { name: 'docs: CHANGELOG version anywhere in text', file: 'src/core/analyzers/docs.js', from: "if (/^\\s*#{1,6}\\s/.test(p.s)) headings.push(p.s);", to: 'headings.push(p.s);', test: T('docs-laws') },
  { name: 'docs: InstallAll without tags required', file: 'src/core/analyzers/docs.js', from: "if (tags.length === 0) return { status: check('installall', 'na', 'not-released'), findings: [] };", to: '', test: T('docs-fixtures') },
  { name: 'docs: InstallAll repo name not matched', file: 'src/core/analyzers/docs.js', from: 'if (repos.some(listed)) return', to: 'if (repos.every(listed) && false) return', test: T('docs-laws') },
  { name: 'docs: missing InstallAll counted as fail', file: 'src/core/analyzers/docs.js', from: "if (list === null) return { status: check('installall', 'skip', 'no-installall'), findings: [] };", to: "if (list === null) return { status: check('installall', 'fail'), findings: [finding('B', 'rules.installall', { params: { repo: '?' } })] };", test: T('docs-laws') },
  // Версии и файлы
  { name: 'versions: #ifndef fallback compared', file: 'src/core/versions.js', from: 'if (m && !guard.includes(m[1]))', to: 'if (m)', test: T('docs-fixtures') },
  { name: 'versions: installer never compared', file: 'src/core/versions.js', from: "if (!apps.some((a) => a.version === inst.version)) {", to: 'if (false) {', test: T('docs-laws') },
  { name: 'versions: test projects counted', file: 'src/core/versions.js', from: 'if (FIXTURE_RE.test(f) || VENDOR_RE.test(f) || isTestPath(f)) continue;', to: 'if (FIXTURE_RE.test(f) || VENDOR_RE.test(f)) continue;', test: T('docs-fixtures') },
  { name: 'versions: lock file not compared', file: 'src/core/versions.js', from: "if (pkg.version !== lock.version) problems.push(", to: 'if (false) problems.push(', test: T('docs-fixtures') },
  { name: 'versions: pyproject not compared', file: 'src/core/versions.js', from: 'if (!mods.some((m) => m.version === py.version)) {', to: 'if (false) {', test: T('docs-fixtures') },
  { name: 'files: untracked files counted in a git repo', file: 'src/core/files.js', from: '  if (isGitRepo(dir)) {\n    const out = git(dir', to: '  if (false) {\n    const out = git(dir', test: T('docs-laws') },
  // Проекты и настройки
  { name: 'projects: foreign clones listed', file: 'src/core/projects.js', from: "if (owner !== 'foreign') {", to: 'if (true) {', test: T('projects-settings') },
  { name: 'projects: skip list ignored', file: 'src/core/projects.js', from: 'if (skip.has(r.toLowerCase())) continue;', to: '', test: T('projects-settings') },
  { name: 'projects: worktrees listed', file: 'src/core/projects.js', from: 'if (st && st.isDirectory() && hasCommits(gitPath)) {', to: 'if (st && (st.isFile() || hasCommits(gitPath))) {', test: T('projects-settings') },
  { name: 'settings: any host accepted', file: 'src/core/settings.js', from: "host: (v) => v === '127.0.0.1' || v === 'localhost',", to: "host: (v) => typeof v === 'string',", test: T('projects-settings') },
  { name: 'settings: broken file throws', file: 'src/core/settings.js', from: "try { json = JSON.parse(raw); } catch { return { settings: out, file, problem: 'broken-json' }; }", to: 'json = JSON.parse(raw);', test: T('projects-settings') },
  // Сервер
  { name: 'server: Host not checked', file: 'src/server/server.js', from: "if (!hosts.has(String(req.headers.host || '').toLowerCase())) return send(res, 403, { error: 'bad host' });", to: '', test: T('server-cli') },
  { name: 'server: Origin not checked', file: 'src/server/server.js', from: "if (origin && !hosts.has(origin.replace(/^https?:\\/\\//i, '').toLowerCase())) return send(res, 403, { error: 'bad origin' });", to: '', test: T('server-cli') },
  { name: 'server: path outside web served', file: 'src/server/server.js', from: "if (!file.startsWith(WEB + path.sep)) return send(res, 403, { error: 'forbidden' });", to: '', test: T('server-cli') },
  // Страница
  { name: 'page: light theme muted text too pale', file: 'web/themes.css', from: '  --muted: rgba(27, 32, 48, 0.76);', to: '  --muted: rgba(27, 32, 48, 0.55);', app: 'tests/app/page.spec.js', grep: 'look law light' },
  { name: 'page: light theme green too light', file: 'web/themes.css', from: '  --good: #087556;', to: '  --good: #0c8a68;', app: 'tests/app/page.spec.js', grep: 'look law light' },
  { name: 'page: result panels stick together', file: 'web/app.css', from: '.content, #result { display: flex;', to: '.content { display: flex;', app: 'tests/app/page.spec.js', grep: 'look law glass 1280' },
  { name: 'page: no narrow layout', file: 'web/app.css', from: '@media (max-width: 760px) {', to: '@media (max-width: 10px) {', app: 'tests/app/page.spec.js', grep: 'look law glass 360' },
  { name: 'page: small hint text', file: 'web/app.css', from: '.hint { color: var(--muted); margin: 8px 0 0; font-size: 13px; }', to: '.hint { color: var(--muted); margin: 8px 0 0; font-size: 12px; }', app: 'tests/app/page.spec.js', grep: 'look law formal 1280' },
  { name: 'page: long names not wrapped', file: 'web/app.css', from: '.summary .who h2 { margin: 0 0 4px; font-size: 20px; overflow-wrap: anywhere; }', to: '.summary .who h2 { margin: 0 0 4px; font-size: 20px; }', app: 'tests/app/page.spec.js', grep: 'look law night 360' },
  { name: 'page: theme not saved', file: 'web/app.js', from: '    store(THEME_KEY, theme);\n', to: '', app: 'tests/app/page.spec.js', grep: 'five themes' },
  { name: 'page: language not applied to findings', file: 'web/app.js', from: 'const tx = f.text[L];', to: 'const tx = f.text.ru;', app: 'tests/app/page.spec.js', grep: 'English' },
  { name: 'page: unknown theme kept', file: 'web/app.js', from: "const theme = THEMES.includes(id) ? id : 'glass';", to: 'const theme = id;', app: 'tests/app/page.spec.js', grep: 'five themes' },
];

// Тяжёлое - с пониженным приоритетом, дети наследуют.
try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* не беда */ }

const filter = process.argv[2] || '';
let caught = 0;
let total = 0;
const survived = [];
for (const m of MUTANTS) {
  if (filter && !m.name.includes(filter)) continue;
  total += 1;
  const file = path.join(ROOT, m.file);
  const orig = fs.readFileSync(file, 'utf8');
  const count = orig.split(m.from).length - 1;
  if (count !== 1) { console.log(`?? ${m.name}: pattern found ${count} times - fix the mutant`); survived.push(m.name); continue; }
  try {
    fs.writeFileSync(file, orig.replace(m.from, m.to));
    const args = m.app
      ? [path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config=playwright.config.js', '--workers=1', '--retries=0', m.app, '-g', m.grep]
      : ['--test', '--test-concurrency=1', m.test];
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    if (r.status !== 0) { caught += 1; console.log(`ok  ${m.name}`); } else { survived.push(m.name); console.log(`XX  ${m.name}: tests stayed green`); }
  } finally {
    fs.writeFileSync(file, orig);
  }
}
console.log(`\nmutants caught: ${caught} of ${total}`);
if (survived.length) { console.log(`survived:\n  ${survived.join('\n  ')}`); process.exitCode = 1; }
