'use strict';
// Предложенные тесты для Python (задание 83): пробник вызывает чистые функции модулей на граничных
// и случайных (с зерном) входах, ответы становятся таблицами тестов unittest - их видят и pytest,
// и unittest. Всё во временной копии, с временным профилем; запись файлов, процессы и сеть в
// пробнике запрещены.

const path = require('path');
const common = require('../tests/common');
const pyRun = require('../tests/python');

const PROBE = path.join(__dirname, 'py', 'probe.py');
const RUNNER = path.join(__dirname, 'py', 'runner.py');
const SKIP_DIR_RE = /(^|\/)(tests?|testing|__tests__|fixtures?|examples?|docs?|node_modules|\.venv|venv|env|build_env|\.ci-venv|site-packages|build|dist|wip|_wip|migrations|scripts|tools|benchmarks?)\//i;
const SKIP_FILE_RE = /(^|\/)(test_[^/]*|[^/]*_test|conftest|setup|__main__|__init__|manage|noxfile|fabfile)\.py$/;
const MAX_MODULES = 40;

// Модуль по пути: src/pkg/mod.py -> pkg.mod; имена только из идентификаторов.
function moduleName(file) {
  let rel = file.replace(/\\/g, '/').replace(/\.py$/, '');
  if (rel.startsWith('src/')) rel = rel.slice(4);
  const parts = rel.split('/');
  if (!parts.every((p) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(p))) return null;
  return parts.join('.');
}

// Какие модули пробовать: не тесты, не окна, не служебные папки; ядро - первым.
function modules(files, read) {
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.py') || SKIP_DIR_RE.test(`${f}`) || SKIP_FILE_RE.test(f)) continue;
    const name = moduleName(f);
    if (!name) continue;
    const text = read(f);
    if (text === null || text === undefined) continue;
    const cls = common.classify(f, text);
    if (cls.ui) continue;
    if (!/^\s*def\s+[A-Za-z]\w*\s*\(/m.test(text)) continue;
    out.push({ file: f, module: name, core: cls.core });
  }
  out.sort((a, b) => (b.core - a.core) || a.file.split('/').length - b.file.split('/').length || a.file.localeCompare(b.file));
  return out.slice(0, MAX_MODULES);
}

function found(files, read) {
  return modules(files, read).length > 0;
}

function profileEnv(base, extra = {}) {
  const prof = path.join(base, 'profile');
  return Object.assign({}, process.env, pyRun.ENV, {
    APPDATA: path.join(prof, 'Roaming'), LOCALAPPDATA: path.join(prof, 'Local'), HOME: prof, USERPROFILE: prof,
    XDG_CONFIG_HOME: path.join(prof, '.config'), XDG_DATA_HOME: path.join(prof, '.local'), PYTHONHASHSEED: '0',
  }, extra);
}

function parseLines(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try { out.push(JSON.parse(line)); } catch { /* не наша строка */ }
  }
  return out;
}

// Пробник одного модуля; зависшую функцию пропускаем и пробуем снова (до трёх раз).
async function probeModule(ctx, mod) {
  const skip = [];
  const targets = [];
  const dropped = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const args = [PROBE, ctx.dir, mod.module, '--seed', String(ctx.seed)];
    if (skip.length) args.push('--skip', skip.join(','));
    const r = await ctx.run(ctx.python, args, { cwd: ctx.dir, env: profileEnv(ctx.base, { PS_MODULE_FILE: mod.file }), timeout: ctx.probeTimeout || 60000, signal: ctx.signal });
    if (r.error) return { error: 'no-python' };
    const lines = parseLines(r.stdout);
    let started = null;
    let done = false;
    for (const l of lines) {
      if (l.skipped) return { skipped: l.skipped, targets: [], dropped: [] };
      if (l.start_probe) started = l.start_probe;
      else if (l.done) done = true;
      else if (l.function) {
        started = null;
        if (l.dropped) dropped.push({ module: mod.module, file: mod.file, name: l.function, why: l.dropped });
        else if (!targets.some((t) => t.name === l.function)) targets.push(Object.assign({ file: mod.file }, l, { name: l.function }));
      }
    }
    if (done || r.cancelled) break;
    if (started) { skip.push(started); dropped.push({ module: mod.module, file: mod.file, name: started, why: 'hangs or too slow' }); continue; }
    break;
  }
  return { targets, dropped };
}

async function probe(ctx) {
  const list = modules(ctx.files, ctx.read);
  const targets = [];
  const dropped = [];
  const skipped = [];
  for (const mod of list) {
    if (ctx.signal && ctx.signal.aborted) break;
    const r = await probeModule(ctx, mod);
    if (r.error) return { error: r.error, targets: [], dropped: [], skipped };
    if (r.skipped) { skipped.push({ file: mod.file, why: r.skipped }); continue; }
    targets.push(...r.targets);
    dropped.push(...r.dropped);
  }
  return { targets, dropped, skipped };
}

const flat = (m) => m.replace(/\./g, '_');
const camel = (s) => s.split(/[_.]/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');

function testPath(module) {
  return `tests/test_score_gen_${flat(module)}.py`;
}

function testId(t) {
  return `${testPath(t.module)}::TestScoreGen${camel(t.module)}::test_${t.name}`;
}

// Файл тестов модуля: таблица «аргументы -> ответ или исключение» на функцию.
// notes: Map id -> строка «что ловит» (после отбора). Без даты: два прогона - один и тот же файл.
function render(module, targets, notes = new Map(), version = '') {
  const lines = [];
  lines.push(`# ProjectScore ${version}: tests written without AI from the current answers of the functions of ${module}`);
  lines.push('# (characterization). Each test stays only because it catches a deliberate bug (a mutant) in the code.');
  for (const t of targets) {
    const n = notes.get(testId(t));
    if (n) lines.push(`#   test_${t.name}: ${n}`);
  }
  lines.push('# If a function was changed on purpose, update its table or delete its test.');
  lines.push('import importlib');
  lines.push('import sys');
  lines.push('import unittest');
  lines.push('from pathlib import Path');
  lines.push('');
  lines.push('ROOT = Path(__file__).resolve().parents[1]');
  lines.push('for _p in (ROOT / "src", ROOT):');
  lines.push('    if _p.is_dir() and str(_p) not in sys.path:');
  lines.push('        sys.path.insert(0, str(_p))');
  lines.push('');
  lines.push(`M = importlib.import_module(${JSON.stringify(module)})`);
  lines.push('');
  lines.push('');
  lines.push('def _call(fn, args):');
  lines.push('    try:');
  lines.push('        return ("ok", fn(*args))');
  lines.push('    except Exception as e:  # noqa: BLE001');
  lines.push('        return ("raises", type(e).__name__)');
  lines.push('');
  lines.push('');
  lines.push(`class TestScoreGen${camel(module)}(unittest.TestCase):`);
  targets.forEach((t, i) => {
    if (i) lines.push('');
    lines.push(`    def test_${t.name}(self):`);
    lines.push('        cases = [');
    for (const c of t.cases) {
      const exp = c.expect === 'ok' ? `("ok", ${c.value})` : `("raises", ${JSON.stringify(c.value)})`;
      lines.push(`            (${c.args}, ${exp}),`);
    }
    lines.push('        ]');
    lines.push('        for args, expected in cases:');
    lines.push('            with self.subTest(args=args):');
    lines.push(`                self.assertEqual(_call(M.${t.name}, args), expected)`);
  });
  lines.push('');
  return lines.join('\n');
}

// Файлы тестов по целям: [{ path, content, tests: [{ id, target }] }].
function files(targets, notes, version) {
  const byMod = new Map();
  for (const t of targets) {
    if (!byMod.has(t.module)) byMod.set(t.module, []);
    byMod.get(t.module).push(t);
  }
  return [...byMod].sort((a, b) => a[0].localeCompare(b[0])).map(([module, list]) => {
    const sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    return { path: testPath(module), content: render(module, sorted, notes, version), tests: sorted.map((t) => ({ id: testId(t), target: t })) };
  });
}

// Прогон тестовых файлов: Map id -> pass|fail|error; hung - тест, на котором застряли.
async function runTests(ctx, paths) {
  const r = await ctx.run(ctx.python, [RUNNER, ctx.dir, ...paths], { cwd: ctx.dir, env: profileEnv(ctx.base), timeout: ctx.testTimeout || 60000, signal: ctx.signal });
  const results = new Map();
  let started = null;
  const loadErrors = [];
  for (const l of parseLines(r.stdout)) {
    if (l.start) started = l.start;
    else if (l.id) { results.set(l.id, l.status); started = null; }
    else if (l.load_error) loadErrors.push(l.file);
  }
  return { results, hung: r.timedOut ? started : null, loadErrors, error: r.error || null, timedOut: !!r.timedOut };
}

module.exports = { lang: 'python', mutLang: 'python', found, modules, moduleName, probe, files, render, runTests, testId, testPath, parseLines };
