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
  // П-030: 10 тем Paint вместо старых пяти
  { name: 'П-030: old light theme goes to OLED', file: 'web/theme.js', from: "light: 'cotton', night:", to: "light: 'oled', night:", test: T('themes') },
  { name: 'П-030: theme block lost from themes.css', file: 'web/themes.css', from: '/* themes-10:css:end */', to: '/* themes-10:css:end */\n:root[data-theme="glass"] { --text: #fff; }', test: T('themes') },
  { name: 'П-030: woff2 served as a download', file: 'src/server/server.js', from: ", '.woff2': 'font/woff2' };", to: ' };', test: T('server-cli') },
  { name: 'П-030: current card without the check', file: 'web/app.js', from: "      b.setAttribute('aria-selected', String(th.id === active));", to: "      b.setAttribute('aria-selected', 'false');", app: 'tests/app/page.spec.js', grep: '10 themes as cards' },
  { name: 'П-030: card preview in the page colours', file: 'web/app.js', from: '    const [bg, text, accent] = th.sw;\n    const box', to: "    const [bg, text, accent] = ['var(--app-base)', 'var(--text)', 'var(--accent)'];\n    const box", app: 'tests/app/page.spec.js', grep: '10 themes as cards' },
  { name: 'П-030: arrows do not move between cards', file: 'web/app.js', from: "      cards[Math.max(0, Math.min(cards.length - 1, i + step))].focus();", to: '', app: 'tests/app/page.spec.js', grep: '10 themes as cards' },
  { name: 'П-030: snow over the panels', file: 'web/app.css', from: '#fx-layer.fx-snow, #fx-layer.fx-frost { z-index: 0; }', to: '#fx-layer.fx-snow, #fx-layer.fx-frost { z-index: 5; }', app: 'tests/app/page.spec.js', grep: 'theme effects' },
  { name: 'П-030: no windows over the panels', file: 'web/app.js', from: "  const FX_HOLES = ['.panel', '.top', '.theme-menu'];", to: "  const FX_HOLES = ['.top'];", app: 'tests/app/page.spec.js', grep: 'theme effects' },
  { name: 'П-030: busy page file not retried', file: 'src/server/server.js', from: "      if (!TRANSIENT.has(e.code) || i >= tries) throw e;", to: '      throw e;', test: T('server-cli') },
  { name: 'П-030: missing file retried', file: 'src/server/server.js', from: "      if (!TRANSIENT.has(e.code) || i >= tries) throw e;", to: '      if (i >= tries) throw e;', test: T('server-cli') },
  { name: 'П-030: retro95 green and red too light', file: 'web/app.css', from: ':root[data-theme="retro95"] { --good: #004a00; --bad: #8b0000; }', to: '', app: 'tests/app/page.spec.js', grep: 'look law retro95 1280' },
  { name: 'П-030: muted text on the active row', file: 'web/app.css', from: '.projects button[aria-current="true"] .p-rel, .tcard', to: '.projects button[aria-current="false"] .p-rel, .tcard', app: 'tests/app/page.spec.js', grep: 'look law term-amber 1280' },
  { name: 'П-030: muted text on the selected card', file: 'web/app.css', from: ', .tcard[aria-selected="true"] .tc-text small { color: var(--text); }', to: ' { color: var(--text); }', app: 'tests/app/page.spec.js', grep: 'look law winter-night 1280' },
  { name: 'П-030: pale secondary text', file: 'web/app.css', from: '  --muted: color-mix(in srgb, var(--text) 74%, var(--app-base));', to: '  --muted: color-mix(in srgb, var(--text) 40%, var(--app-base));', app: 'tests/app/page.spec.js', grep: 'look law cotton 1280' },
  { name: 'П-436: AKIA inside base64 is a key', file: 'src/core/analyzers/security.js', from: "re: /(?<![A-Za-z0-9+/])AKIA[0-9A-Z]{16}(?![A-Za-z0-9+/=])/ }", to: "re: /AKIA[0-9A-Z]{16}/ }", test: T('security') },
  { name: 'Б19: half checked counts as well checked', file: 'src/core/format.js', from: 'return c.total > 0 && c.done * 2 > c.total;', to: 'return c.total > 0 && c.done * 2 >= c.total;', test: T('final') },
  { name: 'Б19: skipped checks counted as done', file: 'src/core/format.js', from: 'return { done: need.filter((c) => c.status === \'ok\' || c.status === \'fail\').length, total: need.length };', to: 'return { done: need.filter((c) => c.status !== \'skip\' || true).length, total: need.length };', test: T('final') },
  { name: 'Б19: na counted as needed', file: 'src/core/format.js', from: 'const need = checks.filter((c) => c.status !== \'na\');', to: 'const need = checks;', test: T('final') },
  { name: 'Б19: weak section is a strength', file: 'src/core/summary.js', from: 's.score !== null && s.score >= 85 && wellChecked(s))', to: 's.score !== null && s.score >= 85)', test: T('final') },
  { name: 'Б19: weak section stays in the rating row', file: 'src/core/rating.js', from: '[s.id, wellChecked(s) ? s.score : null]', to: '[s.id, s.score]', test: T('final') },
  { name: 'Б19: rating overall from all sections', file: 'src/core/rating.js', from: 'const good = report.sections.filter((s) => wellChecked(s));', to: 'const good = report.sections;', test: T('final') },
  { name: 'Б19: models not in the rating', file: 'src/core/rating.js', from: 'const models = mdl && mdl.weight && typeof mdl.score === \'number\' ? mdl.score : null;', to: 'const models = null;', test: T('final') },
  { name: 'В4: constants are plural findings', file: 'src/core/analyzers/texts.js', from: 'if (!CONST_SLOT.test(m[1])) return m[0];', to: 'return m[0];', test: T('look-texts') },
  { name: 'В10: no fallback to node --test', file: 'src/core/tests/js-run.js', from: '    if (nt.length === 0) { result.notes.push(\'no-test-script\'); return result; }', to: '    if (nt.length >= 0) { result.notes.push(\'no-test-script\'); return result; }', test: T('misc-branches') },
  { name: 'В10: node --test in the root, not in tests/', file: 'src/core/tests/js-run.js', from: 'dirs.add(files.includes(`${d}/package.json`) ? d : \'\');', to: 'dirs.add(\'\');', test: T('misc-branches') },
  { name: 'Б7: install scripts run', file: 'src/core/tests/js-run.js', from: '\'npm ci --no-audit --no-fund --ignore-scripts\'', to: '\'npm ci --no-audit --no-fund\'', test: T('misc-branches') },
  { name: 'Б7: installed into the project itself', file: 'src/core/tests/js-run.js', from: '        const cwd = path.join(copy.dir, p.dir);', to: '        const cwd = path.join(root, p.dir);', test: T('misc-branches') },
  { name: 'Б7: failed install still runs the tests', file: 'src/core/tests/js-run.js', from: 'result.output = `${ir.stdout || \'\'}\\n${ir.stderr || \'\'}`.slice(-4000); continue; }', to: 'result.output = `${ir.stdout || \'\'}\\n${ir.stderr || \'\'}`.slice(-4000); }', test: T('misc-branches') },
  { name: 'В1: call named as a function', file: 'src/core/code/parse.js', from: 'if (m[3] && /\\bfunction\\b/.test(m[0].slice(m[0].indexOf(\'(\')))) { re.lastIndex = m.index + m[0].indexOf(\'(\') + 1; continue; }', to: '', test: T('code') },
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
  { name: 'build: InstallAll without tags required', file: 'src/core/analyzers/build.js', from: "if (tags.length === 0) return { status: check('installall', 'na', 'not-released'), findings: [] };", to: '', test: T('docs-fixtures') },
  { name: 'build: InstallAll repo name not matched', file: 'src/core/analyzers/build.js', from: 'if (repos.some(listed)) return', to: 'if (repos.every(listed) && false) return', test: T('build') },
  { name: 'build: missing InstallAll counted as fail', file: 'src/core/analyzers/build.js', from: "if (list === null) return { status: check('installall', 'skip', 'no-installall'), findings: [] };", to: "if (list === null) return { status: check('installall', 'fail'), findings: [finding('B', 'rules.installall', { params: { repo: '?' } })] };", test: T('build') },
  // Версии и файлы
  { name: 'versions: #ifndef fallback compared', file: 'src/core/versions.js', from: 'if (m && !guard.includes(m[1]))', to: 'if (m)', test: T('docs-fixtures') },
  { name: 'versions: installer never compared', file: 'src/core/versions.js', from: "if (!apps.some((a) => a.version === inst.version)) {", to: 'if (false) {', test: T('build') },
  { name: 'versions: test projects counted', file: 'src/core/versions.js', from: ' || isTestPath(f)) continue;', to: ') continue;', test: T('docs-fixtures') },
  { name: 'versions: lock file not compared', file: 'src/core/versions.js', from: "if (pkg.version !== lock.version) problems.push(", to: 'if (false) problems.push(', test: T('docs-fixtures') },
  { name: 'versions: pyproject not compared', file: 'src/core/versions.js', from: 'if (!mods.some((m) => m.version === py.version)) {', to: 'if (false) {', test: T('docs-fixtures') },
  { name: 'files: untracked files counted in a git repo', file: 'src/core/files.js', from: '  if (isGitRepo(dir)) {\n    const out = git(dir', to: '  if (false) {\n    const out = git(dir', test: T('docs-laws') },
  // Безопасность и личное (этап 2)
  { name: 'security: GitHub tokens not recognised', file: 'src/core/analyzers/security.js', from: "  { kind: 'GitHub', re: /\\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/ },\n", to: '', test: T('security') },
  { name: 'security: ignore mark not honoured', file: 'src/core/analyzers/security.js', from: 'if (s.includes(IGNORE_MARK) || s.length > 4000) continue;', to: 'if (s.length > 4000) continue;', test: T('security') },
  { name: 'security: fixtures scanned', file: 'src/core/analyzers/security.js', from: '  if (FIXTURE_RE.test(f) || VENDOR_RE.test(f)) return false;\n  const base', to: '  if (VENDOR_RE.test(f)) return false;\n  const base', test: T('security') },
  { name: 'security: secret still in a file reported twice', file: 'src/core/analyzers/security.js', from: 'if (current.has(key) || seen.has(key)) continue;', to: 'if (seen.has(key)) continue;', test: T('security') },
  { name: 'security: published project personal data only V', file: 'src/core/analyzers/security.js', from: "findings.push(finding(published ? 'B' : 'V', 'security.personal', {", to: "findings.push(finding('V', 'security.personal', {", test: T('security') },
  { name: 'security: history secret of a published project only B', file: 'src/core/analyzers/security.js', from: "findings.push(finding(published ? 'A' : 'B', 'security.secretHistory',", to: "findings.push(finding('B', 'security.secretHistory',", test: T('security') },
  { name: 'security: low entropy counted as a secret', file: 'src/core/analyzers/security.js', from: 'return entropy(v) >= 3.5;', to: 'return true;', test: T('security') },
  { name: 'security: placeholders counted as secrets', file: 'src/core/analyzers/security.js', from: '  if (PLACEHOLDER_RE.test(v)) return false;\n', to: '', test: T('security') },
  { name: 'security: github-main authors not checked', file: 'src/core/analyzers/security.js', from: 'if (text.includes(w.s)) findings.push(', to: 'if (false) findings.push(', test: T('security') },
  { name: 'security: high npm vulnerabilities only B', file: 'src/core/analyzers/security.js', from: "if (total.critical + total.high > 0) findings.push(finding('A', 'security.audit', { params }));", to: "if (total.critical > 0) findings.push(finding('A', 'security.audit', { params }));", test: T('security') },
  { name: 'private: LAN address inside a longer number', file: 'src/core/private.js', from: "{ kind: 'lan', re: new RegExp(`(^|[^0-9.])${LAN_SRC}(?![0-9])`) },", to: "{ kind: 'lan', re: new RegExp(`${LAN_SRC}`) },", test: T('security') },
  { name: 'private: SteamID64 base wrong', file: 'src/core/private.js', from: 'const STEAM_BASE = 76561197960265728n;', to: 'const STEAM_BASE = 76561197960265729n;', test: T('security') },
  { name: 'private: example emails kept', file: 'src/core/private.js', from: "const emails = email && !/noreply|example\\.(com|org|invalid)$/i.test(email) ? [email] : [];", to: 'const emails = email ? [email] : [];', test: T('security') },
  // Сборка и выпуск (этап 2)
  { name: 'build: code version below the tag missed', file: 'src/core/analyzers/build.js', from: "if (c < 0) return { status: check('tag', 'fail')", to: "if (c < -1) return { status: check('tag', 'fail')", test: T('build') },
  { name: 'build: oldest code version compared with the tag', file: 'src/core/analyzers/build.js', from: "return maxVersion(sources.filter((s) => s.kind === 'app' && !s.init).map((s) => s.version));", to: "return (sources.filter((s) => s.kind === 'app' && !s.init).map((s) => s.version).sort(cmpVersion)[0]) || null;", test: T('build') },
  { name: 'build: GitHub behind not noticed', file: 'src/core/analyzers/build.js', from: 'if (cmpVersion(rel, last) < 0) {', to: 'if (false) {', test: T('build') },
  { name: 'build: red CI counted as green', file: 'src/core/analyzers/build.js', from: "if (state === 'success') return { status: check('ci', 'ok'), findings: [] };", to: "if (state !== 'pending') return { status: check('ci', 'ok'), findings: [] };", test: T('build') },
  { name: 'build: CI without runs counted', file: 'src/core/analyzers/build.js', from: "if (count === 0) return { status: check('ci', 'skip', 'ci-none'), findings: [] };", to: '', test: T('build') },
  { name: 'build: any Gitea answer means synced', file: 'src/core/analyzers/build.js', from: 'if (remote && remote === headSha(ctx.root))', to: 'if (remote)', test: T('build') },
  { name: 'versions: pre-release equals release', file: 'src/core/versions.js', from: '  if (pa.length !== pb.length) return pa.length > pb.length ? -1 : 1;\n', to: '', test: T('build') },
  // Здоровье и память (этап 2, без баллов)
  { name: 'health: git status may rewrite the index', file: 'src/core/analyzers/health.js', from: "run('git', ['--no-optional-locks', 'status',", to: "run('git', ['status',", test: T('health') },
  { name: 'health: vague commits threshold too loose', file: 'src/core/analyzers/health.js', from: 'if (vague.length * 5 < subjects.length)', to: 'if (vague.length * 7 < subjects.length)', test: T('health') },
  { name: 'health: big files threshold doubled', file: 'src/core/analyzers/health.js', from: 'if (!m || Number(m[1]) < BIG_FILE) continue;', to: 'if (!m || Number(m[1]) < BIG_FILE * 2) continue;', test: T('health') },
  { name: 'health: fresh branches called forgotten', file: 'src/core/analyzers/health.js', from: 'if (now - Number(ts) * 1000 > 21 * DAY) stale.push(name);', to: 'stale.push(name);', test: T('health') },
  { name: 'health: merged worktree not noticed', file: 'src/core/analyzers/health.js', from: 'if (old || merged) bad.push(name);', to: 'if (old) bad.push(name);', test: T('health') },
  { name: 'memory: staleness never noticed', file: 'src/core/analyzers/health.js', from: 'if (lag > 3) {', to: 'if (lag > 100000) {', test: T('health') },
  { name: 'memory: exact file name not preferred', file: 'src/core/analyzers/health.js', from: 'if (base === `${k}project`) { score = Math.max(score, 3); continue; }', to: 'if (base === `${k}project`) { score = Math.max(score, 2); continue; }', test: T('health') },
  { name: 'memory: catalog line not looked up', file: 'src/core/analyzers/health.js', from: "else if (cat) checks.push(check('catalog', 'ok'));", to: "else if (true) checks.push(check('catalog', 'ok'));", test: T('health') },
  // Сборник с копиями игр (находка 25.10)
  { name: 'versions: nested game copies counted', file: 'src/core/versions.js', from: '|| NESTED_RE.test(f) ', to: '', test: T('docs-laws') },
  { name: 'versions: deep python version files counted', file: 'src/core/versions.js', from: "    if (reader.read === fromPython && f.replace(/^src\\//, '').split('/').length > 2) continue;\n", to: '', test: T('docs-laws') },
  // Тесты Python и раздел «Тесты» (этап 3)
  { name: 'python: coverage not wrapped around pytest', file: 'src/core/tests/python.js', from: 'const args = [...cov, ...testArgs];', to: 'const args = [...testArgs];', test: T('python-run') },
  { name: 'python: tests run without needed packages', file: 'src/core/tests/python.js', from: 'if (tools.missing.length) {', to: 'if (false) {', test: T('python-run') },
  { name: 'python: probe never finds a blind spot', file: 'src/core/tests/python.js', from: 'const caught = !r.summary || r.summary.failed > 0 || r.code !== 0;', to: 'const caught = true;', test: T('python-run') },
  { name: 'python: every test called flaky', file: 'src/core/tests/python.js', from: "s.has('passed') && s.has('failed')", to: 's.size > 0', test: T('python-run') },
  { name: 'python: tests without assert not noticed', file: 'src/core/tests/python.js', from: 'if (!checks.test(text2) && ', to: 'if (false && ', test: T('python-run') },
  { name: 'python: empty files on the map', file: 'src/core/tests/python.js', from: '    if (!(s.num_statements > 0)) continue;', to: '', test: T('python-run') },
  { name: 'junit: failures counted as passed', file: 'src/core/tests/common.js', from: "if (/<(failure|error)\\b/.test(body)) status = 'failed';", to: "if (false) status = 'failed';", test: T('python-run') },
  { name: 'coverage: windows counted in code without windows', file: 'src/core/tests/common.js', from: 'const nonUi = files.filter((f) => !f.ui);', to: 'const nonUi = files;', test: T('python-run') },
  { name: 'coverage: window import not recognised', file: 'src/core/tests/common.js', from: '(PySide6|PyQt5|PyQt6|tkinter|pygame|kivy)', to: '(PyQt5|PyQt6|tkinter|pygame|kivy)', test: T('python-run') },
  { name: 'tests: low core coverage accepted', file: 'src/core/analyzers/tests.js', from: 'if (c !== null && c < CORE_GOAL) {', to: 'if (c !== null && c < 50) {', test: T('python-run') },
  { name: 'tests: missing packages blamed on the code', file: 'src/core/analyzers/tests.js', from: "if (r.missing && r.missing.length) {\n", to: "if (false) {\n", test: T('python-run') },
  { name: 'tests: no tests is not a finding', file: 'src/core/analyzers/tests.js', from: "findings.push(finding('A', 'tests.none'));", to: '', test: T('python-run') },
  { name: 'js: regex literal with a quote breaks the body', file: 'src/core/tests/js.js', from: "if (text[j] === '/') { i = j; continue; }", to: '', test: T('static-tests') },
  { name: 'js: skipped tests not noticed', file: 'src/core/tests/js.js', from: "if (m[3] === '.skip' || m[3] === '.todo')", to: "if (m[3] === '.todo')", test: T('static-tests') },
  { name: 'csharp: braces in strings counted', file: 'src/core/tests/csharp.js', from: ".replace(/@?\"(?:[^\"\\\\]|\\\\.|\"\")*\"/g, '\"\"')", to: '', test: T('static-tests') },
  { name: 'server: source outside the project served', file: 'src/server/server.js', from: "const root = knownRoot(String(url.searchParams.get('path') || ''));", to: "const root = fs.realpathSync.native(path.resolve(String(url.searchParams.get('path') || '.')));", test: T('safepath') },
  // Тесты JS и C# (этап 4)
  { name: 'js: parent test context leaks into the project run', file: 'src/core/tests/js-run.js', from: '  delete env.NODE_TEST_CONTEXT;\n', to: '', test: T('js-cs-run') },
  // образец встречался 2 раза с 8a62a5a (ветка «зависимости в копии») - мутант не запускался; теперь по мутанту на ветку
  { name: 'js: run without node_modules (copy)', file: 'src/core/tests/js-run.js', from: "      if ((p.plan.unit || p.plan.web) && p.deps.length && !fs.existsSync(path.join(root, p.dir, 'node_modules')) && deep.deps) {", to: '      if (false) {', test: T('misc-branches') },
  { name: 'js: run without node_modules', file: 'src/core/tests/js-run.js', from: "      } else if ((p.plan.unit || p.plan.web) && p.deps.length && !fs.existsSync(path.join(root, p.dir, 'node_modules'))) {", to: '      } else if (false) {', test: T('js-cs-run') },
  { name: 'js: Electron tests not marked as never run', file: 'src/core/tests/js-run.js', from: "        result.electron = 'never';\n", to: '', test: T('js-cs-run') },
  { name: 'js: Playwright run without a pointer lock stub', file: 'src/core/tests/js-run.js', from: 'const safe = stubsPointerLock(files, read, p.dir) && headlessConfig(files, read, p.dir);', to: 'const safe = true;', test: T('js-cs-run') },
  { name: 'js: partial line that never ran', file: 'src/core/tests/js-run.js', from: 'if (counts.some((c) => c === 0) && (lineHits.get(line) || 0) > 0) partial.add(line);', to: 'if (counts.some((c) => c === 0)) partial.add(line);', test: T('js-cs-run') },
  { name: 'js: missing modules not read', file: 'src/core/tests/js-run.js', from: "if (!/^node:/.test(name)) out.add(name);", to: '', test: T('js-cs-run') },
  { name: 'csharp: a branch line of a nested class counted twice', file: 'src/core/tests/csharp-run.js', from: 'if (cc && !f.seenBranch.has(num)) {', to: 'if (cc) {', test: T('js-cs-run') },
  { name: 'csharp: test files counted as coverage targets', file: 'src/core/tests/csharp-run.js', from: "|| /tests?\\//i.test(rel)) continue;", to: ') continue;', test: T('js-cs-run') },
  { name: 'tests: blocked Playwright not said', file: 'src/core/analyzers/tests.js', from: "if (jsRun.playwright === 'blocked')", to: 'if (false)', test: T('js-cs-run') },
  // Моды (этап 5)
  { name: 'mods: GitHub links in Workshop texts allowed', file: 'src/core/analyzers/mods.js', from: "if (GITHUB_RE.test(text)) findings.push(", to: 'if (false) findings.push(', test: T('mods') },
  { name: 'mods: heavy preview accepted', file: 'src/core/analyzers/mods.js', from: 'else if (size.bytes > PREVIEW_MAX)', to: 'else if (false)', test: T('mods') },
  { name: 'mods: small preview accepted', file: 'src/core/analyzers/mods.js', from: 'else if (Math.min(size.w, size.h) < 512)', to: 'else if (false)', test: T('mods') },
  { name: 'mods: wrong icon size accepted', file: 'src/core/analyzers/mods.js', from: 'if (!s || s.w !== 276 || s.h !== 162) {', to: 'if (!s) {', test: T('mods') },
  { name: 'mods: Russian description not required', file: 'src/core/analyzers/mods.js', from: "!info.ru_description ? 'RU' : null", to: 'null', test: T('mods') },
  { name: 'mods: JPEG width and height swapped', file: 'src/core/analyzers/mods.js', from: 'return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), bytes: buf.length };', to: 'return { w: buf.readUInt16BE(i + 5), h: buf.readUInt16BE(i + 7), bytes: buf.length };', test: T('mods') },
  { name: 'docs: mod checks not added', file: 'src/core/analyzers/docs.js', from: '  if (md) { findings.push(...md.findings); checks.push(...md.checks); }\n', to: '', test: T('mods') },
  { name: 'tests: missing game counted as a failed run', file: 'src/core/analyzers/tests.js', from: "      if (!r.ran && (r.notes || []).includes('game-missing')) continue;\n", to: '', test: T('mods') },
  { name: 'tests: Lua laws not recognised', file: 'src/core/analyzers/tests.js', from: " || lua.some((f) => /_law\\.lua$/.test(f))", to: '', test: T('mods') },
  { name: 'mods run: ci_all FAIL lines read as OK', file: 'src/core/tests/mods-run.js', from: "status: m[3] === 'OK' ? 'passed' : 'failed' }); continue; }", to: "status: 'passed' }); continue; }", test: T('mods') },
  { name: 'security: an alphabet counted as a secret', file: 'src/core/analyzers/security.js', from: '  if (/0123456789|abcdefghij|ABCDEFGHIJ/.test(v)) return false;\n', to: '', test: T('security') },
  // Код (этап 6)
  { name: 'code: comments counted as code', file: 'src/core/code/parse.js', from: "if (two === '//') { const e = text.indexOf('\\n', i); const j = e < 0 ? n : e; out.push(blank(text.slice(i, j))); i = j; continue; }", to: '', test: T('code') },
  { name: 'code: ?? and ?. counted as a ternary', file: 'src/core/code/parse.js', from: "js: /\\b(if|for|while|case|catch)\\b|&&|\\|\\||\\?\\?|\\?(?![.?:])/g,", to: "js: /\\b(if|for|while|case|catch)\\b|&&|\\|\\||\\?\\?|\\?/g,", test: T('code') },
  { name: 'code: branch goes to the outer function', file: 'src/core/code/parse.js', from: '(list[a].e - list[a].s) - (list[b].e - list[b].s)', to: '(list[b].e - list[b].s) - (list[a].e - list[a].s)', test: T('code') },
  { name: 'code: Lua blocks closed by the wrong end', file: 'src/core/code/parse.js', from: "if (['function', 'if', 'do', 'repeat'].includes(t[1])) depth++;", to: "if (['function', 'if', 'repeat'].includes(t[1])) depth++;", test: T('code') },
  { name: 'code: very complex function only a B', file: 'src/core/analyzers/code.js', from: "complex[0].complexity > VERY_COMPLEX ? 'A' : 'B'", to: "'B'", test: T('code') },
  { name: 'code: generated files analysed', file: 'src/core/analyzers/code.js', from: '    if (GENERATED_RE.test(text.slice(0, 600))) continue;\n', to: '', test: T('code') },
  { name: 'code: duplicates inside one spot reported', file: 'src/core/analyzers/code.js', from: 'if (prev.file === f.file && Math.abs(prev.i - i) < DUP_WINDOW) continue;', to: '', test: T('code') },
  { name: 'code: calls from tests not counted', file: 'src/core/analyzers/code.js', from: 'for (const f of [...files, ...refs]) for (const t of f.tokens)', to: 'for (const f of files) for (const t of f.tokens)', test: T('code') },
  { name: 'code: linter warnings of the venv counted', file: 'src/core/analyzers/code.js', from: "return !SKIP_RE.test(rel) && !rel.startsWith('..');", to: 'return true;', test: T('code') },
  { name: 'code: risk ignores coverage', file: 'src/core/analyzers/code.js', from: 't.coverage !== null && t.coverage < 60', to: 't.coverage !== null', test: T('code') },
  { name: 'code: tiles not in the report', file: 'src/core/analyzers/code.js', from: '  res.tiles = tiles.slice(0, 400);\n', to: '  res.tiles = [];\n', test: T('code') },
  { name: 'page: cut tile labels kept', file: 'web/app.js', from: '    fitTileLabels();\n', to: '', app: 'tests/app/page.spec.js', grep: 'code tiles' },
  { name: 'page: tile area not by lines', file: 'web/app.js', from: 'shown.map((x) => Object.assign({ value: x.lines }, x))', to: 'shown.map((x) => Object.assign({ value: 1 }, x))', app: 'tests/app/page.spec.js', grep: 'code tiles' },
  // Вид и тексты (этап 7)
  { name: 'look: contrast law off', file: 'src/core/look/laws.js', from: 'if (k < need) out.push(', to: 'if (false) out.push(', test: T('look-texts') },
  { name: 'look: tap law also on the desktop', file: 'src/core/look/laws.js', from: '    if (mobile) {\n      const r = el.getBoundingClientRect();', to: '    if (true) {\n      const r = el.getBoundingClientRect();', test: T('look-texts') },
  { name: 'look: overlap of parent and child counted', file: 'src/core/look/laws.js', from: 'if (t[i].el.contains(t[j].el) || t[j].el.contains(t[i].el)) continue;', to: '', test: T('look-texts') },
  { name: 'look: missing meta viewport not noticed', file: 'src/core/look/laws.js', from: "if (mobile && !meta) out.push({ kind: 'viewport', label: 'meta viewport' });\n  else ", to: '', test: T('look-texts') },
  { name: 'look: static server serves outside the project', file: 'src/core/look/web-run.js', from: "if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }", to: '', test: T('look-texts') },
  { name: 'look: JS errors on load ignored', file: 'src/core/analyzers/look.js', from: "if (errs.length) findings.push(finding('B', 'look.errors',", to: "if (false) findings.push(finding('B', 'look.errors',", test: T('look-texts') },
  { name: 'look: Qt window called checkable', file: 'src/core/analyzers/look.js', from: "checks.push(check('screens', 'skip', 'no-hook', { ui: [...kinds].join(', ') }));", to: "checks.push(check('screens', 'skip', 'press-look'));", test: T('look-texts') },
  { name: 'look: img without alt allowed', file: 'src/core/analyzers/look.js', from: "if (!/\\balt=/i.test(m[1])) problems.alt.push(at(m.index));", to: '', test: T('look-texts') },
  { name: 'texts: Russian in the English block allowed', file: 'src/core/analyzers/texts.js', from: 'if (st.index !== undefined && CYR.test(st.s) && en.some(', to: 'if (false && en.some(', test: T('look-texts') },
  { name: 'texts: plural without a placeholder flagged', file: 'src/core/analyzers/texts.js', from: "const PLURAL_RE = /(\\$\\{[^}]+\\}|\\{\\w+\\}|%d|\\{\\d\\})\\s+(", to: "const PLURAL_RE = /(\\$\\{[^}]+\\}|\\{\\w+\\}|%d|\\{\\d\\}|:)\\s+(", test: T('look-texts') },
  { name: 'texts: dot in English flagged too', file: 'src/core/analyzers/texts.js', from: 'if (CYR.test(st.s) && RU_DOT_RE.test(st.s))', to: 'if (RU_DOT_RE.test(st.s))', test: T('look-texts') },
  { name: 'texts: logic files read as interface', file: 'src/core/analyzers/texts.js', from: '    return common.classify(f, ctx.read(f)).ui;', to: '    return true;', test: T('look-texts') },
  { name: 'messages: dot decimals in Russian', file: 'src/core/messages.js', from: "    if (typeof v === 'number' && lang === 'ru') return String(v).replace('.', ',');\n", to: '', test: T('look-texts') },
  // Скорость и память (этап 8)
  { name: 'speed: warm-up points counted as growth', file: 'src/core/speed/proc.js', from: "const p = points.slice(opts.warmup === undefined ? 2 : opts.warmup);", to: 'const p = points;', test: T('speed') },
  { name: 'speed: noise counted as growth', file: 'src/core/speed/proc.js', from: "&& (p[p.length - 1] - p[0]) > base * (opts.total || 0.15);", to: ';', test: T('speed') },
  { name: 'speed: app started in the real profile', file: 'src/core/speed/speed-run.js', from: "    if (!envName) return { kind: null, note: 'no-temp-profile' };\n    const main =", to: '    const main =', test: T('speed') },
  { name: 'speed: printer apps started', file: 'src/core/speed/speed-run.js', from: "    if (devices) return { kind: null, note: 'device-risk' };\n    const envName = profileEnv(files, read);\n    if (!envName) return { kind: null, note: 'no-temp-profile' };\n    const main", to: "    const envName = profileEnv(files, read);\n    if (!envName) return { kind: null, note: 'no-temp-profile' };\n    const main", test: T('speed') },
  { name: 'speed: system folders taken as the project data folder', file: 'src/core/speed/speed-run.js', from: 'if (m && !SKIP_ENV.has(m[1])) return m[1];', to: 'if (m) return m[1];', test: T('speed') },
  { name: 'speed: app run from the project folder', file: 'src/core/speed/speed-run.js', from: "const cwd = opts.noCopy ? root : common.copyProject(root, { base, linkNodeModules: true }).dir;", to: 'const cwd = root;', test: T('speed') },
  { name: 'speed: settings never spoiled', file: 'src/core/speed/speed-run.js', from: "else if (/\\.(json|ini|cfg|conf|xml|txt|dat|settings|toml|yaml|yml)$/i.test(e.name)) { fs.writeFileSync(p, GARBAGE); changed.push(path.relative(profile, p)); }", to: '', test: T('speed') },
  { name: 'speed: idle CPU limit raised', file: 'src/core/analyzers/speed.js', from: "if (typeof r.idleCpuPct === 'number' && r.idleCpuPct > 5)", to: "if (typeof r.idleCpuPct === 'number' && r.idleCpuPct > 500)", test: T('speed') },
  { name: 'speed: crash on broken settings only a B', file: 'src/core/analyzers/speed.js', from: "findings.push(finding('A', 'speed.broken',", to: "findings.push(finding('B', 'speed.broken',", test: T('speed') },
  { name: 'speed: long frames not reported', file: 'src/core/analyzers/speed.js', from: "if (r.longFrames && r.longFrames.length) start.push(", to: 'if (false) start.push(', test: T('speed') },
  { name: 'speed: heavy build not noticed', file: 'src/core/analyzers/speed.js', from: 'else if (dist.mb > DIST_MB) {', to: 'else if (false) {', test: T('speed') },
  // Итог, история, отчёт, рейтинг, ввод, телефон, модели (этап 9)
  { name: 'summary: a rule repeated in weaknesses', file: 'src/core/summary.js', from: "    if (f.level === 'V' || seen.has(f.rule)) continue;", to: "    if (f.level === 'V') continue;", test: T('final') },
  { name: 'history: a broken line breaks the history', file: 'src/core/history.js', from: '    try { out.push(JSON.parse(line)); } catch { /* битая строка */ }', to: '    out.push(JSON.parse(line));', test: T('final') },
  { name: 'export: HTML not escaped', file: 'src/core/export.js', from: "function esc(s) { return String(s).replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c])); }", to: 'function esc(s) { return String(s); }', test: T('final') },
  { name: 'import: file:// links allowed', file: 'src/core/importer.js', from: "if (!URL_RE.test(u) || /^-/.test(u)) {", to: 'if (/^-/.test(u)) {', test: T('final') },
  { name: 'import: links inside an archive allowed', file: 'src/core/importer.js', from: '      if (e.isSymbolicLink()) return false;\n', to: '', test: T('final') },
  { name: 'server: imported code runs without a confirm', file: 'src/server/server.js', from: "if (untrusted.has(dir.toLowerCase()) && body.confirm !== true) return send(res, 409, { error: 'confirm required', untrusted: true });\n        const p =", to: 'const p =', test: T('final') },
  { name: 'server: phone access without a key', file: 'src/server/server.js', from: "if (fromLan && url.pathname.startsWith('/api/') && keyOf(req, url) !== state.lan.key)", to: 'if (false)', test: T('final') },
  { name: 'rating: coverage not in the row', file: 'src/core/rating.js', from: '    cover: tf.cover,\n', to: '', test: T('final') },
  { name: 'rating: best language instead of worst', file: 'src/core/rating.js', from: 'return v.length ? Math.min(...v) : null;', to: 'return v.length ? Math.max(...v) : null;', test: T('final') },
  { name: 'rating: not measured written as 0', file: 'src/core/rating.js', from: "    cover: core === null && all === null ? null : { core, all },", to: "    cover: { core: core || 0, all: all || 0 },", test: T('final') },
  { name: 'rating: unparsed mutants counted', file: 'src/core/rating.js', from: "r.mutants && typeof r.mutants.total === 'number' && typeof r.mutants.caught === 'number'", to: 'r.mutants', test: T('final') },
  { name: 'rating: cancel ignored', file: 'src/core/rating.js', from: '    if (opts.signal && opts.signal.aborted) break;\n    const p = projects[i];', to: '    const p = projects[i];', test: T('final') },
  { name: 'cycle: CI threshold always ok', file: 'src/core/analyzers/cycle.js', from: "yes('cCiThreshold', ci.some(", to: "yes('cCiThreshold', true || ci.some(", test: T('final') },
  { name: 'models: weak counted as acceptable', file: 'src/core/analyzers/models.js', from: "return { verdict: value >= good ? 'good' : value >= ok ? 'ok' : 'weak', good, ok };", to: "return { verdict: value >= good ? 'good' : 'ok', good, ok };", test: T('models') },
  { name: 'models: claimed metric counts as measured', file: 'src/core/analyzers/models.js', from: '    let held = !!(v && heldOut);', to: '    let held = !!v;', test: T('models') },
  { name: 'models: LFS rule ignored', file: 'src/core/analyzers/models.js', from: '&& bytes > HEAVY && !lfs.some(', to: '&& bytes > HEAVY && ![].some(', test: T('models') },
  { name: 'models: strong weaker than medium accepted', file: 'src/core/analyzers/models.js', from: "const verdictV = !grows ? 'weak' : vr >= 95", to: 'const verdictV = vr >= 95', test: T('models') },
  // Проекты и настройки
  { name: 'projects: foreign clones listed', file: 'src/core/projects.js', from: "if (owner !== 'foreign') {", to: 'if (true) {', test: T('projects-settings') },
  { name: 'projects: skip list ignored', file: 'src/core/projects.js', from: 'if (skip.has(r.toLowerCase())) continue;', to: '', test: T('projects-settings') },
  { name: 'projects: worktrees listed', file: 'src/core/projects.js', from: 'if (st && st.isDirectory() && hasCommits(gitPath)) {', to: 'if (st && (st.isFile() || hasCommits(gitPath))) {', test: T('projects-settings') },
  { name: 'settings: any host accepted', file: 'src/core/settings.js', from: "host: (v) => v === '127.0.0.1' || v === 'localhost',", to: "host: (v) => typeof v === 'string',", test: T('projects-settings') },
  { name: 'settings: broken file throws', file: 'src/core/settings.js', from: "try { json = JSON.parse(raw); } catch { return { settings: out, file, problem: 'broken-json' }; }", to: 'json = JSON.parse(raw);', test: T('projects-settings') },
  // Сервер
  { name: 'server: Host not checked', file: 'src/server/server.js', from: "if (!hosts.has(host)) return send(res, 403, { error: 'bad host' });", to: '', test: T('server-cli') },
  { name: 'server: Origin not checked', file: 'src/server/server.js', from: "if (origin && !hosts.has(origin.replace(/^https?:\\/\\//i, '').toLowerCase())) { send(res, 403", to: "if (false) { send(res, 403", test: T('server-cli') },
  { name: 'server: path outside web served', file: 'src/server/server.js', from: "if (!file.startsWith(WEB + path.sep)) return send(res, 403, { error: 'forbidden' });", to: '', test: T('server-cli') },
  // Ревью 30.10 (0.1.1): каждый новый закон ловит свой мутант
  { name: 'safepath: link out of the project followed', file: 'src/core/safepath.js', from: 'if (!realFile || !within(realFile, realRoot)) return null;', to: 'if (!realFile) return null;', test: T('safepath') },
  { name: 'server: source from any folder', file: 'src/server/server.js', from: 'return safepath.rootAllowed(p, list);', to: 'return safepath.rootAllowed(p, [p]);', test: T('safepath') },
  { name: 'server: phone scores any folder', file: 'src/server/server.js', from: "if (fromLan && !knownRoot(body.path.trim())) return send(res, 403, { error: 'not a known project' });", to: '', test: T('safepath') },
  { name: 'notes: 0 tests counted as a run', file: 'src/core/tests/notes.js', from: 'if (r.summary && !(r.summary.total > 0)) {', to: 'if (false) {', test: T('runs-honest') },
  { name: 'notes: 0 tests green', file: 'src/core/tests/notes.js', from: "if (s && !(s.total > 0)) return 'none';", to: '', test: T('runs-honest') },
  { name: 'python: coverage json without -i', file: 'src/core/tests/python.js', from: "'json', '-i', ", to: "'json', ", test: T('runs-honest') },
  { name: 'python: failed coverage report silent', file: 'src/core/tests/python.js', from: 'if (first.covError) result.notes.push(', to: 'if (false) result.notes.push(', test: T('runs-honest') },
  { name: 'python: pytest functions run by unittest', file: 'src/core/tests/python.js', from: 'if (!tools.pytest && st.plain > 0 && st.cases === 0) {', to: 'if (false) {', test: T('runs-honest') },
  { name: 'python: unittest without -s tests', file: 'src/core/tests/python.js', from: "    args.push('-s', dir);\n", to: '', test: T('runs-honest') },
  { name: 'python: own venv without pytest not said', file: 'src/core/tests/python.js', from: "py.own ? `venv-no-pytest:${py.venv}` : 'no-pytest'", to: "'no-pytest'", test: T('runs-honest') },
  { name: 'runall: project verdict in every language row', file: 'src/core/runall.js', from: "| ${p.title} | ${VERDICT[r.verdict] || '?'} | ${r.lang} |", to: '| ${p.title} | ${p.verdict} | ${r.lang} |', test: T('runs-honest') },
  { name: 'js-run: electron in a file path is a window test', file: 'src/core/tests/js-run.js', from: 'ELECTRON_RE.test(withoutPaths(cmd))', to: "ELECTRON_RE.test(cmd || '')", test: T('runs-honest') },
  { name: 'js-run: no npm ci note', file: 'src/core/tests/js-run.js', from: "        result.notes.push(`no-node-modules:${p.dir || '.'}`);\n", to: '', test: T('runs-honest') },
  { name: 'mods-run: build without the game', file: 'src/core/tests/mods-run.js', from: 'if (build && game && !(opts.exists || fs.existsSync)(game)) {', to: 'if (false) {', test: T('runs-honest') },
  { name: 'common: CI timeout ignored', file: 'src/core/tests/common.js', from: 'ci ? Math.ceil(ci * 1.5) : 0', to: '0', test: T('runs-honest') },
  { name: 'common: mutation_check.py not a mutate script', file: 'src/core/tests/common.js', from: '(mutate|mutant|mutation)', to: '(mutate)', test: T('runs-honest') },
  { name: 'repo: work in another branch not found', file: 'src/core/repo.js', from: 'if (n >= minAhead && ', to: 'if (n >= 999 && ', test: T('runs-honest') },
  { name: 'csharp-run: empty coverlet report silent', file: 'src/core/tests/csharp-run.js', from: "} else if (result.ran) result.notes.push('coverlet-empty');", to: '}', test: T('runs-honest') },
  { name: 'csharp-run: time is the sum of tests', file: 'src/core/tests/csharp-run.js', from: 'const time = Number.isFinite(span) && span >= 0 ? span : ', to: 'const time = ', test: T('runs-honest') },
  { name: 'python: default_rng is not a law', file: 'src/core/tests/python.js', from: 'default_rng\\(|', to: '', test: T('false-findings') },
  { name: 'js: expect.poll is not a check', file: 'src/core/tests/js.js', from: '|\\bexpect\\.(poll|soft)\\s*\\(', to: '', test: T('false-findings') },
  { name: 'js: check in a helper not counted', file: 'src/core/tests/js.js', from: ' && !callsHelper(body, helpers)) empty.push', to: ') empty.push', test: T('false-findings') },
  { name: 'csharp: test name lost', file: 'src/core/tests/csharp.js', from: "const name = sig ? sig[1] : '?';", to: "const name = '?';", test: T('false-findings') },
  { name: 'parse: regex literals as text', file: 'src/core/code/parse.js', from: "if (lang === 'js' && c === '/' && regexAllowed(out)) {", to: 'if (false) {', test: T('false-findings') },
  { name: 'health: memory prefix word ignored', file: 'src/core/analyzers/health.js', from: '      if (!s && words[0] && words[0].length >= 5 && k.startsWith(words[0])) s = 1.5;\n', to: '', test: T('false-findings') },
  { name: 'models: git-ignored model files counted', file: 'src/core/analyzers/models.js', from: 'const modelFiles = trackedModels.length ? trackedModels : walk(root)', to: 'const modelFiles = walk(root)', test: T('false-findings') },
  { name: 'models: score passport not read', file: 'src/core/analyzers/models.js', from: '(passportOf(ptext) || scorePassportOf(ptext))', to: 'passportOf(ptext)', test: T('false-findings') },
  { name: 'files: tags of other packages kept', file: 'src/core/files.js', from: 'return !name || name === own;', to: 'return true;', test: T('false-findings') },
  { name: 'security: big history called no git', file: 'src/core/analyzers/security.js', from: "if (r.error === 'ENOBUFS') {", to: 'if (false) {', test: T('false-findings') },
  { name: 'cli: weighted models say no score', file: 'src/cli.js', from: '    if (x.weight) out.push(', to: '    if (false) out.push(', test: T('false-findings') },
  { name: 'messages: four dots', file: 'src/core/messages.js', from: ".replace(/\\.\\.\\.\\./g, '...');", to: ';', test: T('server-cli') },
  { name: 'cli: unknown key is a folder', file: 'src/cli.js', from: "    else if (a.startsWith('--')) out.unknown = a;\n", to: '', test: T('server-cli') },
  { name: 'page: chart labels scale with the viewBox', file: 'web/charts.js', from: '        t.style.fontSize = `${(Number(t.dataset.px) / k).toFixed(2)}px`;\n', to: '', app: 'tests/app/page.spec.js', grep: 'summary: ring' },
  { name: 'common: copy is not a git repo', file: 'src/core/tests/common.js', from: '  if (opts.git !== false) gitShadow(root, dir);\n', to: '', test: T('runs-honest') },
  // Страница
  { name: 'page: light theme green too light', file: 'web/app.css', from: '  --good: #087556; --mid: #9a6200; --bad: #c53030;', to: '  --good: #3fcf8e; --mid: #9a6200; --bad: #c53030;', app: 'tests/app/page.spec.js', grep: 'look law cotton' },
  { name: 'page: result panels stick together', file: 'web/app.css', from: '.content, #result { display: flex;', to: '.content { display: flex;', app: 'tests/app/page.spec.js', grep: 'look law glass 1280' },
  { name: 'page: no narrow layout', file: 'web/app.css', from: '@media (max-width: 900px) {', to: '@media (max-width: 10px) {', app: 'tests/app/page.spec.js', grep: 'look law glass 360' },
  { name: 'page: small hint text', file: 'web/app.css', from: '.hint { color: var(--muted); margin: 8px 0 0; font-size: 13px; }', to: '.hint { color: var(--muted); margin: 8px 0 0; font-size: 12px; }', app: 'tests/app/page.spec.js', grep: 'look law formal 1280' },
  { name: 'page: long names not wrapped', file: 'web/app.css', from: '.summary .who h2 { margin: 0 0 4px; font-size: 20px; overflow-wrap: anywhere; }', to: '.summary .who h2 { margin: 0 0 4px; font-size: 20px; }', app: 'tests/app/page.spec.js', grep: 'look law night 360' },
  { name: 'page: theme not saved', file: 'web/theme.js', from: '    try { if (storage) storage.setItem(STORAGE_KEY, theme.id); } catch (_) { /* не беда */ }\n    return theme.id;', to: '    return theme.id;', app: 'tests/app/page.spec.js', grep: '10 themes as cards' },
  { name: 'page: language not applied to findings', file: 'web/app.js', from: 'const tx = f.text[L];', to: 'const tx = f.text.ru;', app: 'tests/app/page.spec.js', grep: 'English' },
  { name: 'page: unknown theme kept', file: 'web/theme.js', from: 'return has(MIGRATE, low) ? MIGRATE[low] : DEFAULT;', to: 'return low;', test: T('themes') },
  // Загрузка (замечание Алексея 25.10)
  { name: 'page: old numbers stay while loading', file: 'web/app.js', from: '    state.report = null;\n    state.loading = p;\n', to: '', app: 'tests/app/page.spec.js', grep: 'old numbers vanish' },
  { name: 'page: late answer for the previous project shown', file: 'web/app.js', from: '    if (id !== state.reqId) return;\n', to: '', app: 'tests/app/page.spec.js', grep: 'old numbers vanish' },
  { name: 'page: error keeps the spinner', file: 'web/app.js', from: '    state.loading = null;\n    state.busy = false;', to: '    state.loading = report ? null : state.loading;\n    state.busy = false;', app: 'tests/app/page.spec.js', grep: 'failed request' },
  // П-725: ProjectScore сам пишет тесты
  { name: 'П-725: imported code gets tests without a confirm', file: 'src/server/server.js', from: "if (untrusted.has(dir.toLowerCase()) && body.confirm !== true) return send(res, 409, { error: 'confirm required', untrusted: true });\n        const langs", to: 'const langs', test: T('gen') },
  { name: "П-725: test failing on real code kept", file: "src/core/gen/select.js", from: "    if (a === 'pass' && b === 'pass') ok.push(id);", to: "    if (a === 'pass' || b === 'pass') ok.push(id);", test: T('gen') },
  { name: "П-725: duplicate test kept", file: "src/core/gen/select.js", from: "    if (fresh.length === 0) { dropped.push({ id, why: 'duplicate' }); continue; }", to: "", test: T('gen') },
  { name: "П-725: test catching nothing kept", file: "src/core/gen/select.js", from: "    if (k.size === 0) { dropped.push({ id, why: 'catches-nothing' }); continue; }", to: "", test: T('gen') },
  { name: "П-725: hang does not count as a kill", file: "src/core/gen/select.js", from: "    if (s === 'fail' || s === 'error' || run.hung === id) out.push(id);", to: "    if (s === 'fail' || s === 'error') out.push(id);", test: T('gen') },
  { name: "П-725: mutants not spread across rules", file: "src/core/gen/mutants.js", from: "  if (list.length <= limit) return list;", to: "  return list.slice(0, limit);", test: T('gen') },
  { name: "П-725: patch misses the no-newline mark", file: "src/core/gen/patch.js", from: "    if (noEol) out.push('\\\\ No newline at end of file');", to: "", test: T('gen') },
  { name: "П-725: taken branch name reused", file: "src/core/gen/patch.js", from: "  for (let i = 2; taken(name) && i < 100; i++) name = `tests/score-${d}-${i}`;", to: "", test: T('gen') },
  { name: "П-725: build failure goes on", file: "src/core/gen/index.js", from: "    if (r1.error || r1.buildFailed) { result.notes.push(r1.error || 'build-failed'); return result; }", to: "    if (r1.error) { result.notes.push(r1.error); return result; }", test: T('gen') },
  { name: "П-725: patch for an unfinished job", file: "src/server/server.js", from: "        if (!job || job.kind !== 'gen' || job.status !== 'done' || !job.result) return send(res, 404, { error: 'no such result' });", to: "        if (!job) return send(res, 404, { error: 'no such result' });", test: T('gen') },
  { name: 'П-725: Python probe without lengths at the boundary', file: 'src/core/gen/py/probe.py', from: '    sizes = [n for n in extra.get("int", []) if 0 < n <= 40][:6]', to: '    sizes = []', test: T('gen') },
  { name: 'П-725: JS probe without lengths at the boundary', file: 'src/core/gen/js/probe.js', from: '  const sizes = (extra.int || []).filter((n) => n > 0 && n <= 40).slice(0, 6);', to: '  const sizes = [];', test: T('gen') },
  { name: "П-725: patch shown in the page, not downloaded", file: "src/server/server.js", from: "          const name = `${String(r.project).replace(/[^\\w.-]+/g, '_')}-score-tests.patch`;", to: "          const name = 'x';", test: T('gen') },
  { name: "П-725: pipeline goes on after a cancel", file: "src/core/gen/index.js", from: "      if (opts.signal && opts.signal.aborted) { result.notes.push('cancelled'); break; }\n", to: "", test: T('gen-branches') },
  { name: "П-725: mutant run that did not start counts kills", file: "src/core/gen/index.js", from: "        m.killedBy = run.error ? [] : sel.killers(m.tests.map((t) => t.id), run);", to: "        m.killedBy = sel.killers(m.tests.map((t) => t.id), run);", test: T('gen-branches') },
  { name: "П-725: file with no green test delivered", file: "src/core/gen/index.js", from: "      if (!tests.length) continue;\n", to: "", test: T('gen-branches') },
  { name: "П-725: same lines mutated once per test", file: "src/core/gen/index.js", from: "        if (seen.has(key)) continue;\n", to: "", test: T('gen-branches') },
  { name: "П-725: JS run goes on after an error", file: "src/core/gen/javascript.js", from: "    if (r.error) { error = r.error; break; }\n", to: "", test: T('gen-branches') },
  { name: "П-725: JS time-out is a load error", file: "src/core/gen/javascript.js", from: "    if (!got.size && !r.timedOut) loadErrors.push(p);", to: "    if (!got.size) loadErrors.push(p);", test: T('gen-branches') },
  { name: "П-725: Python hung function not skipped on retry", file: "src/core/gen/python.js", from: "    if (started) { skip.push(started); dropped.push(", to: "    if (started) { dropped.push(", test: T('gen-branches') },
  { name: "П-725: Python cancelled run taken as a hang", file: "src/core/gen/python.js", from: "    if (done || r.cancelled) break;", to: "    if (done) break;", test: T('gen-branches') },
  { name: "П-725: Python hung test without a time-out", file: "src/core/gen/python.js", from: "hung: r.timedOut ? started : null,", to: "hung: started,", test: T('gen-branches') },
  { name: "П-725: Lua harness failure called no lupa", file: "src/core/gen/lua.js", from: "why: /No module named/.test(r.stderr) ? 'no lupa in the project Python' : 'harness failed'", to: "why: 'no lupa in the project Python'", test: T('gen-branches') },
  { name: "П-725: Lua law that did not load not reported", file: "src/core/gen/lua.js", from: "    if (!got.loaded) loadErrors.push(p);\n", to: "", test: T('gen-branches') },
  { name: "П-725: C# test without an outcome passes", file: "src/core/gen/csharp.js", from: "    if (id) out.set(id, outcome === 'Passed' ? 'pass' : 'fail');", to: "    if (id) out.set(id, outcome !== 'Failed' ? 'pass' : 'fail');", test: T('gen-branches') },
  { name: "П-725: C# probe retried with no start mark", file: "src/core/gen/csharp.js", from: "      } else break;\n", to: "      }\n", test: T('gen-branches') },
  { name: "П-725: unclosed block comment not masked", file: "src/core/gen/mutants.js", from: "      const end = e < 0 ? n : e + 2;", to: "      const end = e < 0 ? i + 2 : e + 2;", test: T('gen-branches') },
  { name: "П-725: patch of an empty file starts at line 1", file: "src/core/gen/patch.js", from: "out.push(`@@ -${was.length ? 1 : 0},${was.length} +", to: "out.push(`@@ -1,${was.length} +", test: T('gen-branches') },
  { name: 'П-725: test helpers leave temp folders', file: 'tests/core/helpers.js', from: "process.on('exit', () => { for (const d of [QUIET_MEMORY, QUIET_SHOTS, QUIET_DATA]) rm(d); });", to: '', test: T('gen-branches') },
  { name: "П-725: proposed tests: small mutant lines", file: "web/app.css", from: ".gen-kills li { font-size: 13px;", to: ".gen-kills li { font-size: 12.5px;", app: "tests/app/page.spec.js", grep: "proposed tests block cotton 360" },
  { name: "П-725: proposed tests: pale numbers in the code", file: "web/app.css", from: ".gen-code .hl-n { color: color-mix(in srgb, var(--mid) 45%, var(--text)); }", to: ".gen-code .hl-n { color: var(--mid); }", app: "tests/app/page.spec.js", grep: "proposed tests block cotton 360" },
  { name: "П-725: proposed tests: code scrolls sideways", file: "web/app.css", from: "white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4;", to: "white-space: pre; tab-size: 4;", app: "tests/app/page.spec.js", grep: "proposed tests block cotton 360" },
  { name: "П-725: proposed tests: no help", file: "web/app.js", from: "    help.append(ol);\n    p.append(help);\n", to: "    help.append(ol);\n", app: "tests/app/page.spec.js", grep: "proposed tests block cotton 360" },
  { name: "П-725: proposed tests: long path on every mutant line", file: "web/app.js", from: "m.file === own ? t('gen.line', { n: m.line }) : `${m.file}:${m.line}`", to: "`${m.file}:${m.line}`", app: "tests/app/page.spec.js", grep: "proposed tests block cotton 360" },
];

// Тяжёлое - с пониженным приоритетом, дети наследуют.
try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* не беда */ }

// --check: только проверить, что каждый образец мутанта встречается в файле ровно один раз.
const checkOnly = process.argv.includes('--check');
const filter = process.argv.slice(2).find((a) => !a.startsWith('--')) || '';
const BACKUP = path.join(os.tmpdir(), 'projectscore-mutate-backup');
fs.mkdirSync(BACKUP, { recursive: true });
const backupOf = (rel) => path.join(BACKUP, rel.replace(/[\\/]/g, '__'));
for (const f of fs.readdirSync(BACKUP)) {
  const rel = f.split('__').join('/');
  if (fs.existsSync(path.join(ROOT, rel))) { fs.copyFileSync(path.join(BACKUP, f), path.join(ROOT, rel)); console.log(`restored from a copy: ${rel}`); }
  fs.unlinkSync(path.join(BACKUP, f));
}
let caught = 0;
let total = 0;
const survived = [];
for (const m of MUTANTS) {
  // «re:a|b» - отбор регулярным выражением по имени (несколько групп мутантов за один прогон).
  if (filter && !(filter.startsWith('re:') ? new RegExp(filter.slice(3)).test(m.name) : m.name.includes(filter))) continue;
  total += 1;
  const file = path.join(ROOT, m.file);
  const orig = fs.readFileSync(file, 'utf8');
  const count = orig.split(m.from).length - 1;
  if (count !== 1) { console.log(`?? ${m.name}: pattern found ${count} times - fix the mutant`); survived.push(m.name); continue; }
  if (checkOnly) { caught += 1; continue; }
  fs.copyFileSync(file, backupOf(m.file));
  try {
    fs.writeFileSync(file, orig.replace(m.from, m.to));
    const args = m.app
      ? [path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config=playwright.config.js', '--workers=1', '--retries=0', m.app, '-g', m.grep]
      : ['--test', '--test-concurrency=1', m.test];
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    if (r.status !== 0) { caught += 1; console.log(`ok  ${m.name}`); } else { survived.push(m.name); console.log(`XX  ${m.name}: tests stayed green`); }
  } finally {
    fs.copyFileSync(backupOf(m.file), file);
    fs.unlinkSync(backupOf(m.file));
  }
}
console.log(`\nmutants caught: ${caught} of ${total}`);
if (survived.length) { console.log(`survived:\n  ${survived.join('\n  ')}`); process.exitCode = 1; }
