'use strict';
// Общее для прогонов чужих тестов (этапы 3-4): временная копия проекта, разбор отчётов
// JUnit, деление файлов на «ядро» и «окна», сводка покрытия по ветвям.
//
// Проект ProjectScore только читает: тесты запускаются во временной копии, отчёты
// покрытия пишутся во временную папку. Закон-хэш в тестах это проверяет.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// Папки, которые в копию не идут: окружения, сборки, кэши. node_modules подключается
// ссылкой (junction) на оригинал - только для чтения.
const COPY_SKIP = new Set(['.git', '.venv', 'venv', 'build_env', '.ci-venv', 'env', 'node_modules', 'dist', 'build', 'out', 'bin', 'obj',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'coverage', 'htmlcov', 'test-results', 'playwright-report', '.vs', '.idea', 'wip']);
const MAX_FILE = 200 * 1024 * 1024;

function tmpRoot(prefix = 'projectscore-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Какие файлы копировать: в git-репо - под git и новые неигнорируемые (данные и модели
// из .gitignore бывают по гигабайту - их не трогаем); без git - обход без служебных папок.
function filesToCopy(root) {
  const { git } = require('../files');
  if (fs.existsSync(path.join(root, '.git'))) {
    const out = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    if (out !== null) return out.split('\0').filter(Boolean);
  }
  const list = [];
  const walk = (rel) => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!COPY_SKIP.has(e.name)) walk(r); } else if (e.isFile()) list.push(r);
    }
  };
  walk('');
  return list;
}

// Копия проекта во временную папку. Возвращает { base, dir, files, bytes }.
function copyProject(root, opts = {}) {
  const base = opts.base || tmpRoot();
  const dir = path.join(base, path.basename(root));
  fs.mkdirSync(dir, { recursive: true });
  let files = 0;
  let bytes = 0;
  const maxTotal = opts.maxTotal || 2 * 1024 * 1024 * 1024;
  for (const rel of opts.files || filesToCopy(root)) {
    const first = rel.split('/')[0];
    if (COPY_SKIP.has(first) && first !== 'build') continue;
    const s = path.join(root, rel);
    let st;
    try { st = fs.statSync(s); } catch { continue; }
    if (!st.isFile() || st.size > MAX_FILE || bytes + st.size > maxTotal) continue;
    const d = path.join(dir, rel);
    fs.mkdirSync(path.dirname(d), { recursive: true });
    fs.copyFileSync(s, d);
    files++;
    bytes += st.size;
  }
  if (opts.linkNodeModules !== false) linkNodeModules(root, dir);
  if (opts.git !== false) gitShadow(root, dir);
  return { base, dir, files, bytes };
}

// Копия - тоже git-репо: свой .git/config оригинала (почта автора, remote) и индекс из скопированных
// файлов. Тесты проектов, которые читают `git ls-files` и `git config` (законы «нет личного»), иначе
// падали в копии ложно красными (точечный прогон 30.10: MudRunnerMods test_privacy). Оригинал не трогается.
function gitShadow(root, dir) {
  const cfg = path.join(root, '.git', 'config');
  let st;
  try { st = fs.statSync(path.join(root, '.git')); } catch { return false; }
  if (!st.isDirectory() || !fs.existsSync(cfg)) return false;
  const run = (args) => spawnSync('git', args, { cwd: dir, windowsHide: true, timeout: 120000 });
  if (run(['init', '-q']).status !== 0) return false;
  fs.copyFileSync(cfg, path.join(dir, '.git', 'config'));
  run(['config', 'core.hooksPath', path.join(dir, '.git', 'no-hooks')]);
  run(['add', '-A']);
  return true;
}

// node_modules оригинала - ссылкой в копию (папка и вложенные пакеты рабочих областей).
function linkNodeModules(root, dir) {
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    const src = path.join(root, rel, 'node_modules');
    if (fs.existsSync(src) && !fs.existsSync(path.join(dir, rel, 'node_modules'))) {
      try { fs.symlinkSync(src, path.join(dir, rel, 'node_modules'), 'junction'); } catch { /* без ссылки тесты скажут сами */ }
    }
    if (rel.split(/[\\/]/).length > 2) continue;
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { entries = []; }
    for (const e of entries) {
      if (e.isDirectory() && !COPY_SKIP.has(e.name) && !e.name.startsWith('.') && fs.existsSync(path.join(root, rel, e.name, 'package.json'))) {
        stack.push(path.join(rel, e.name));
      }
    }
  }
}

// Удалить временную папку. Ссылки junction удаляются как ссылки (без захода внутрь).
function removeTmp(base) {
  if (!base || !base.startsWith(os.tmpdir())) return;
  const unlinkJunctions = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { try { fs.rmdirSync(p); } catch { /* пусть */ } } } else if (e.isDirectory()) unlinkJunctions(p);
    }
  };
  unlinkJunctions(base);
  try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }); } catch { /* временная папка */ }
}

function xmlAttr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&') : null;
}

// JUnit XML (pytest --junitxml, node --test-reporter=junit, dotnet trx не тут).
// Возвращает { tests: [{ name, file, time, status }] }, status: passed|failed|skipped.
function parseJunit(xml) {
  const tests = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[3] || '';
    let status = 'passed';
    if (/<(failure|error)\b/.test(body)) status = 'failed';
    else if (/<skipped\b/.test(body)) status = 'skipped';
    tests.push({
      name: `${xmlAttr(attrs, 'classname') || ''}${xmlAttr(attrs, 'classname') ? '::' : ''}${xmlAttr(attrs, 'name') || '?'}`,
      file: xmlAttr(attrs, 'file'),
      time: Number(xmlAttr(attrs, 'time')) || 0,
      status,
    });
  }
  return { tests };
}

function summarize(tests) {
  const out = { total: tests.length, passed: 0, failed: 0, skipped: 0, time: 0 };
  for (const t of tests) { out[t.status]++; out.time += t.time; }
  out.time = Math.round(out.time * 100) / 100;
  return out;
}

// Ядро логики - по имени папки; «окна» - по папке или по импорту оконной библиотеки.
const CORE_DIRS = new Set(['core', 'game', 'games', 'engine', 'logic', 'model', 'models', 'rules', 'ai', 'watcher', 'sim', 'physics',
  'domain', 'solver', 'brain', 'agent', 'agents', 'learn', 'training', 'board', 'world', 'analyzers']);
const UI_DIRS = new Set(['ui', 'gui', 'widgets', 'windows', 'views', 'view', 'screens', 'renderer', 'web', 'public', 'pages', 'components', 'wpf', 'xaml']);
const UI_IMPORT_RE = /^\s*(from|import)\s+(PySide6|PyQt5|PyQt6|tkinter|pygame|kivy)\b|require\(['"]electron['"]\)|\bdocument\.|System\.Windows\b/m;

function classify(file, text) {
  const parts = file.replace(/\\/g, '/').toLowerCase().split('/');
  const dirs = parts.slice(0, -1);
  const ui = dirs.some((d) => UI_DIRS.has(d)) || (text !== null && text !== undefined && UI_IMPORT_RE.test(text));
  const core = !ui && dirs.some((d) => CORE_DIRS.has(d));
  return { ui, core };
}

// Сводка покрытия по файлам: [{ file, branches: {covered, total}, lines: {covered, total}, missing, partial, ui, core }].
// Возвращает { all, core, coreFound } - проценты по ветвям (null - ветвей нет).
function coverageSummary(files) {
  const sum = (list) => {
    const b = list.reduce((a, f) => ({ c: a.c + f.branches.covered, t: a.t + f.branches.total }), { c: 0, t: 0 });
    const l = list.reduce((a, f) => ({ c: a.c + f.lines.covered, t: a.t + f.lines.total }), { c: 0, t: 0 });
    return {
      branches: b.t === 0 ? null : Math.round((b.c / b.t) * 1000) / 10,
      lines: l.t === 0 ? null : Math.round((l.c / l.t) * 1000) / 10,
      branchTotal: b.t,
      files: list.length,
    };
  };
  const nonUi = files.filter((f) => !f.ui);
  const core = nonUi.filter((f) => f.core);
  return { all: sum(nonUi), core: sum(core.length ? core : nonUi), coreFound: core.length > 0 };
}

// Вывод mutate-скрипта: «пойман X из Y» в разных записях.
function parseMutants(text) {
  const lines = String(text).split(/\r?\n/).reverse();
  for (const l of lines) {
    if (!/mutant|мутант|caught|killed|убит|пойман/i.test(l)) continue;
    const m = l.match(/(\d+)\s*(?:of|из|\/)\s*(\d+)/i);
    if (m && Number(m[2]) > 0 && Number(m[1]) <= Number(m[2])) return { caught: Number(m[1]), total: Number(m[2]) };
  }
  return null;
}

// Тайм-аут прогона: настройка (минуты) или timeout-minutes из CI проекта с запасом в полтора раза
// (под coverage и пониженным приоритетом тесты идут дольше; ревью 30.10, Б3: AiBoy - 180 мин в CI).
const DEFAULT_TIMEOUT = 15 * 60000;
function ciTimeout(files, read, settingMin) {
  let ci = 0;
  for (const f of files) {
    if (!/^\.(gitea|github)\/workflows\/[^/]+\.ya?ml$/i.test(f)) continue;
    for (const m of String(read(f) || '').matchAll(/^\s*timeout-minutes:\s*(\d+)/gm)) ci = Math.max(ci, Number(m[1]));
  }
  const min = Math.max(Number(settingMin) > 0 ? Number(settingMin) : 0, ci ? Math.ceil(ci * 1.5) : 0);
  return min > 0 ? Math.max(min * 60000, DEFAULT_TIMEOUT) : DEFAULT_TIMEOUT;
}

// Скрипт мутантов: tools/mutate.py, tools/mutation_check.py, tests/web/compiler-mutate.js ... (ревью 30.10, Б15).
const MUTATE_RE = /(^|\/)[^/]*(mutate|mutant|mutation)[^/]*\.(py|js|cjs|mjs|ps1)$/i;
function mutateScript(files, ext = null) {
  const list = files.filter((f) => MUTATE_RE.test(f) && !/(^|\/)(node_modules|site-packages|\.venv|venv|vendor|fixtures?)\//.test(f)
    && !/\.(test|spec)\.[cm]?js$|(^|\/)test_[^/]*\.py$|_test\.py$/i.test(f)
    && (!ext || f.toLowerCase().endsWith(`.${ext}`)));
  const rank = (f) => (/^tools\//.test(f) ? 0 : /^(tests?|scripts)\//.test(f) ? 1 : 2) * 100 + f.split('/').length;
  return list.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] || null;
}

module.exports = { filesToCopy, copyProject, gitShadow, removeTmp, linkNodeModules, parseJunit, summarize, classify, coverageSummary, parseMutants, tmpRoot, ciTimeout, mutateScript, DEFAULT_TIMEOUT, COPY_SKIP, CORE_DIRS };
