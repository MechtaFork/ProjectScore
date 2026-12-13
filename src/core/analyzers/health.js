'use strict';
// Здоровье репозитория и память проекта (этап 2) - отдельно, БЕЗ баллов.
// Только чтение: git log / for-each-ref / worktree list / status --no-optional-locks
// (status без этого флага может переписать .git/index), чтение файлов памяти Claude и
// каталога проектов.

const fs = require('fs');
const path = require('path');
const { finding, check } = require('../format');
const { register } = require('../messages');
const { runSync } = require('../run');
const { loadCatalog } = require('../projects');
const { lastCommitTime } = require('../repo');

const DAY = 24 * 3600 * 1000;
const BIG_FILE = 5 * 1024 * 1024;
const VAGUE_RE = /^(wip|fix(es)?|update[sd]?|upd|test|tmp|temp|changes?|commit|asdf+|qwe+|\.+|-+|правки|фикс|изменения|обновление|коммит)$/i;
const KEEP_BRANCHES = new Set(['main', 'master', 'github-main', 'gh-pages', 'gh-pub']);

register({
  messages: {
    'health.commits': {
      ru: { title: 'Непонятные сообщения коммитов: {count} из {total}', why: 'По «fix» или «wip» через месяц не понять, что менялось и зачем.', fix: 'Писать, что изменилось для пользователя: например {examples} - так нельзя.' },
      en: { title: 'Vague commit messages: {count} of {total}', why: 'A month later "fix" or "wip" says nothing about what changed and why.', fix: 'Say what changed for the user; for example {examples} is not enough.' },
    },
    'health.bigFiles': {
      ru: { title: 'Большие файлы в истории git: {count}', why: 'Файлы больше 5 МБ навсегда раздувают репозиторий, клонирование и выкладку.', fix: 'Хранить такие файлы вне git (выпуск, Git LFS); самые большие: {list}.' },
      en: { title: 'Big files in git history: {count}', why: 'Files over 5 MB bloat the repository, cloning and publishing forever.', fix: 'Keep such files outside git (release assets, Git LFS); the biggest: {list}.' },
    },
    'health.branches': {
      ru: { title: 'Забытые ветки: {count}', why: 'Ветки не слиты в main и не менялись больше трёх недель: работа может потеряться.', fix: 'Слить или удалить: {list}.' },
      en: { title: 'Forgotten branches: {count}', why: 'The branches are not merged into main and untouched for three weeks: work can get lost.', fix: 'Merge or delete: {list}.' },
    },
    'health.worktrees': {
      ru: { title: 'Забытые рабочие копии (worktree): {count}', why: 'Рабочая копия в wip занимает место и держит ветку; папки уже нет или работа давно стоит.', fix: 'git worktree remove / prune: {list}.' },
      en: { title: 'Forgotten worktrees: {count}', why: 'A worktree in wip takes space and holds a branch; the folder is gone or the work has stopped.', fix: 'git worktree remove / prune: {list}.' },
    },
    'health.dirty': {
      ru: { title: 'Незакоммиченные изменения: {count}', why: 'Правки не в git: их легко потерять, и проверки CI их не видят.', fix: 'Закоммитить или отменить.' },
      en: { title: 'Uncommitted changes: {count}', why: 'The edits are not in git: easy to lose, and CI does not see them.', fix: 'Commit or revert them.' },
    },
    'health.untracked': {
      ru: { title: 'Файлы вне git: {count}', why: 'Новые файлы не добавлены и не в .gitignore - неясно, нужны ли они.', fix: 'Добавить в git или в .gitignore.' },
      en: { title: 'Files outside git: {count}', why: 'New files are neither added nor ignored - unclear whether they are needed.', fix: 'Add them to git or to .gitignore.' },
    },
    'memory.missing': {
      ru: { title: 'Нет файла памяти проекта', why: 'Следующая сессия Claude начнёт с нуля: не узнает решений и граблей.', fix: 'Записать память проекта: что это, версия, решения, грабли, точка продолжения.' },
      en: { title: 'No project memory file', why: 'The next Claude session starts from scratch, without decisions and pitfalls.', fix: 'Write the project memory: what it is, version, decisions, pitfalls, where to continue.' },
    },
    'memory.stale': {
      ru: { title: 'Память проекта отстала на {days} дн. ({file})', why: 'После последней записи памяти в проекте были коммиты: память говорит неправду.', fix: 'Обновить память: что сделано, точка продолжения.' },
      en: { title: 'Project memory is {days} days behind ({file})', why: 'There were commits after the memory was last written: it tells an old story.', fix: 'Update the memory: what is done, where to continue.' },
    },
    'memory.noPoint': {
      ru: { title: 'В памяти нет точки продолжения ({file})', why: 'Неясно, с чего начать следующую сессию.', fix: 'Добавить абзац «Точка продолжения: ...».' },
      en: { title: 'The memory has no "where to continue" ({file})', why: 'It is unclear where the next session should start.', fix: 'Add a paragraph "Where to continue: ...".' },
    },
    'memory.catalog': {
      ru: { title: 'Проекта нет в каталоге проектов', why: 'Каталог - общий список для ноутбука и страниц; без строки проект теряется.', fix: 'Добавить строку в catalog_data.py и запустить gen.py.' },
      en: { title: 'The project is not in the projects catalog', why: 'The catalog is the shared list for the laptop and pages; without a line the project gets lost.', fix: 'Add a line to catalog_data.py and run gen.py.' },
    },
  },
  checks: {
    commits: { ru: 'Понятные сообщения коммитов', en: 'Clear commit messages' },
    bigFiles: { ru: 'Большие файлы в истории', en: 'Big files in history' },
    branches: { ru: 'Забытые ветки', en: 'Forgotten branches' },
    worktrees: { ru: 'Забытые worktree', en: 'Forgotten worktrees' },
    clean: { ru: 'Всё закоммичено', en: 'Everything committed' },
    memFile: { ru: 'Файл памяти проекта', en: 'Project memory file' },
    memFresh: { ru: 'Память не отстала от коммитов', en: 'Memory is not behind the commits' },
    memPoint: { ru: 'Точка продолжения в памяти', en: 'Where to continue in the memory' },
    catalog: { ru: 'Строка в каталоге проектов', en: 'Line in the projects catalog' },
  },
  notes: {
    'few-commits': { ru: 'коммитов меньше пяти', en: 'fewer than five commits' },
    'no-memory-dir': { ru: 'папка памяти Claude не найдена', en: 'Claude memory folder not found' },
    'outside-projects': { ru: 'проект вне папки Projects', en: 'the project is outside the Projects folder' },
    'no-catalog': { ru: 'каталог проектов не найден', en: 'projects catalog not found' },
    'no-memory': { ru: 'нет файла памяти', en: 'no memory file' },
    'found-in': { ru: '{file}', en: '{file}' },
  },
});

function mb(n) {
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function list(items, max = 4) {
  return items.slice(0, max).join(', ') + (items.length > max ? ', ...' : '');
}

function mainBranch(root, run) {
  for (const b of ['main', 'master']) {
    if (run('git', ['rev-parse', '--verify', '-q', `refs/heads/${b}`], { cwd: root, timeout: 10000 }).code === 0) return b;
  }
  return null;
}

function checkCommits(root, run) {
  const r = run('git', ['log', '-50', '--no-merges', '--format=%s'], { cwd: root, timeout: 20000 });
  const subjects = r.code === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : [];
  // По одному-двум коммитам о привычке судить рано.
  if (subjects.length < 5) return { status: check('commits', 'na', 'few-commits'), findings: [] };
  const vague = subjects.filter((s) => s.trim().length < 6 || VAGUE_RE.test(s.trim()));
  if (vague.length * 5 < subjects.length) return { status: check('commits', 'ok'), findings: [] };
  return {
    status: check('commits', 'fail'),
    findings: [finding('V', 'health.commits', { params: { count: vague.length, total: subjects.length, examples: list([...new Set(vague)].map((s) => `«${s}»`), 3) } })],
  };
}

function checkBigFiles(root, run) {
  const objs = run('git', ['rev-list', '--objects', '--all'], { cwd: root, timeout: 60000 });
  if (objs.code !== 0) return { status: check('bigFiles', 'skip'), findings: [] };
  const sizes = run('git', ['cat-file', '--batch-check=%(objecttype) %(objectsize) %(rest)'], { cwd: root, input: objs.stdout, timeout: 60000 });
  if (sizes.code !== 0) return { status: check('bigFiles', 'skip'), findings: [] };
  const big = new Map();
  for (const line of sizes.stdout.split(/\r?\n/)) {
    const m = line.match(/^blob (\d+) (.*)$/);
    if (!m || Number(m[1]) < BIG_FILE) continue;
    const name = m[2] || '?';
    big.set(name, Math.max(big.get(name) || 0, Number(m[1])));
  }
  if (big.size === 0) return { status: check('bigFiles', 'ok'), findings: [] };
  const top = [...big].sort((a, b) => b[1] - a[1]).map(([n, s]) => `${n} (${mb(s)})`);
  return { status: check('bigFiles', 'fail'), findings: [finding('B', 'health.bigFiles', { params: { count: big.size, list: list(top, 3) } })] };
}

function checkBranches(root, run, now) {
  const main = mainBranch(root, run);
  if (!main) return { status: check('branches', 'na'), findings: [] };
  const un = run('git', ['branch', '--no-merged', main, '--format=%(refname:short)%09%(committerdate:unix)'], { cwd: root, timeout: 20000 });
  if (un.code !== 0) return { status: check('branches', 'skip'), findings: [] };
  const stale = [];
  for (const line of un.stdout.split(/\r?\n/).filter(Boolean)) {
    const [name, ts] = line.split('\t');
    if (KEEP_BRANCHES.has(name) || /^(publish|gh)-/.test(name)) continue;
    if (now - Number(ts) * 1000 > 21 * DAY) stale.push(name);
  }
  if (stale.length === 0) return { status: check('branches', 'ok'), findings: [] };
  return { status: check('branches', 'fail'), findings: [finding('V', 'health.branches', { params: { count: stale.length, list: list(stale) } })] };
}

function checkWorktrees(root, run, now) {
  const r = run('git', ['worktree', 'list', '--porcelain'], { cwd: root, timeout: 20000 });
  if (r.code !== 0) return { status: check('worktrees', 'skip'), findings: [] };
  const blocks = r.stdout.split(/\r?\n\r?\n/).map((b) => b.trim()).filter(Boolean).slice(1);
  if (blocks.length === 0) return { status: check('worktrees', 'na'), findings: [] };
  const main = mainBranch(root, run);
  const bad = [];
  for (const b of blocks) {
    const wt = (b.match(/^worktree (.+)$/m) || [])[1];
    const head = (b.match(/^HEAD ([0-9a-f]+)$/m) || [])[1];
    const branch = ((b.match(/^branch refs\/heads\/(.+)$/m) || [])[1]) || '';
    if (!wt) continue;
    const name = path.basename(wt);
    if (/^prunable/m.test(b) || !fs.existsSync(wt)) { bad.push(name); continue; }
    const t = head ? run('git', ['log', '-1', '--format=%ct', head], { cwd: root, timeout: 10000 }) : null;
    const old = t && t.code === 0 && now - Number(t.stdout.trim()) * 1000 > 14 * DAY;
    const merged = main && branch && run('git', ['merge-base', '--is-ancestor', `refs/heads/${branch}`, `refs/heads/${main}`], { cwd: root, timeout: 10000 }).code === 0;
    if (old || merged) bad.push(name);
  }
  if (bad.length === 0) return { status: check('worktrees', 'ok'), findings: [] };
  return { status: check('worktrees', 'fail'), findings: [finding('V', 'health.worktrees', { params: { count: bad.length, list: list(bad) } })] };
}

function checkClean(root, run) {
  const r = run('git', ['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=normal'], { cwd: root, timeout: 30000 });
  if (r.code !== 0) return { status: check('clean', 'skip'), findings: [] };
  const lines = r.stdout.split(/\r?\n/).filter(Boolean);
  const untracked = lines.filter((l) => l.startsWith('??')).length;
  const changed = lines.length - untracked;
  const findings = [];
  if (changed > 0) findings.push(finding('B', 'health.dirty', { params: { count: changed } }));
  if (untracked > 0) findings.push(finding('V', 'health.untracked', { params: { count: untracked } }));
  return { status: check('clean', findings.length ? 'fail' : 'ok'), findings };
}

// ---------- Память проекта ----------

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*(name|description|modified):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function norm(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9а-яё]/g, '');
}

// Все файлы памяти: <memoryRoot>/*/memory/*.md.
function memoryFiles(memoryRoot) {
  const out = [];
  let dirs;
  try { dirs = fs.readdirSync(memoryRoot, { withFileTypes: true }); } catch { return null; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const mem = path.join(memoryRoot, d.name, 'memory');
    let files;
    try { files = fs.readdirSync(mem); } catch { continue; }
    for (const f of files) if (f.endsWith('.md') && f !== 'MEMORY.md') out.push(path.join(mem, f));
  }
  return out;
}

// Лучший файл памяти для проекта: имя файла «<проект>-project.md» > имя содержит проект >
// описание содержит проект; при равенстве - самый свежий.
function findMemory(files, names) {
  const keys = [...new Set(names.map(norm).filter((k) => k.length >= 3))];
  let best = null;
  for (const f of files) {
    const base = norm(path.basename(f, '.md'));
    // Совпадение по СЛОВАМ имени файла, а не подстрокой (ревью 30.10, Б13: «hub» в github-...;
    // Б20: teardown-*.md для TearDownMyMods).
    const words = path.basename(f, '.md').toLowerCase().split(/[-_\s.]+/).map(norm).filter(Boolean);
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const fm = frontmatter(text);
    const descWords = new Set(String(`${fm.name || ''} ${fm.description || ''}`).toLowerCase().split(/[^a-z0-9а-яё]+/));
    let score = 0;
    for (const k of keys) {
      if (base === `${k}project`) { score = Math.max(score, 3); continue; }
      let s = 0;
      for (let a = 0; a < words.length && s < 2.5; a++) {
        for (let b = a + 1; b <= words.length; b++) if (words.slice(a, b).join('') === k) { s = 2.5 + (a === 0 ? 0.3 : 0); break; }
      }
      if (!s && words[0] && words[0].length >= 5 && k.startsWith(words[0])) s = 1.5;
      if (!s && descWords.has(k)) s = 1;
      score = Math.max(score, s);
    }
    if (score === 0) continue;
    const modified = Date.parse(fm.modified || '') || fs.statSync(f).mtimeMs;
    if (!best || score > best.score || (score === best.score && modified > best.modified)) best = { file: f, score, modified, text };
  }
  return best;
}

function memoryChecks(root, opts) {
  const checks = [];
  const findings = [];
  const projectsRoot = opts.projectsRoot ? path.resolve(opts.projectsRoot) : null;
  const inside = projectsRoot && path.resolve(root).toLowerCase().startsWith(projectsRoot.toLowerCase() + path.sep);
  const catalog = loadCatalog(opts.catalogFile);
  const rel = inside ? path.relative(path.dirname(projectsRoot), path.resolve(root)).replace(/\\/g, '/').toLowerCase() : null;
  const cat = rel ? catalog.get(rel) : null;

  const files = opts.memoryRoot ? memoryFiles(opts.memoryRoot) : null;
  if (files === null) {
    checks.push(check('memFile', 'skip', 'no-memory-dir'), check('memFresh', 'skip', 'no-memory-dir'), check('memPoint', 'skip', 'no-memory-dir'));
  } else {
    const names = [path.basename(root)];
    if (cat) names.push(cat.name || '', cat.gitea || '');
    const mem = findMemory(files, names);
    if (!mem) {
      findings.push(finding('V', 'memory.missing'));
      checks.push(check('memFile', 'fail'), check('memFresh', 'na', 'no-memory'), check('memPoint', 'na', 'no-memory'));
    } else {
      const file = path.basename(mem.file);
      checks.push(check('memFile', 'ok', 'found-in', { file }));
      const last = lastCommitTime(root);
      const lag = last ? Math.floor((last - mem.modified) / DAY) : 0;
      if (lag > 3) {
        findings.push(finding('V', 'memory.stale', { params: { days: lag, file } }));
        checks.push(check('memFresh', 'fail'));
      } else {
        checks.push(check('memFresh', last ? 'ok' : 'na'));
      }
      if (/точк[аиу]\s+продолжения|where to continue/i.test(mem.text)) checks.push(check('memPoint', 'ok'));
      else { findings.push(finding('V', 'memory.noPoint', { params: { file } })); checks.push(check('memPoint', 'fail')); }
    }
  }
  if (!inside) checks.push(check('catalog', 'na', 'outside-projects'));
  else if (catalog.size === 0) checks.push(check('catalog', 'skip', 'no-catalog'));
  else if (cat) checks.push(check('catalog', 'ok'));
  else { findings.push(finding('V', 'memory.catalog')); checks.push(check('catalog', 'fail')); }
  return { checks, findings };
}

// Возвращает два блока без баллов: { health, memory }.
// opts: { run, now, memoryRoot, catalogFile, projectsRoot }
function analyze(root, opts = {}) {
  const run = opts.run || runSync;
  const now = opts.now ? +opts.now : Date.now();
  const isGit = fs.existsSync(path.join(root, '.git'));
  let health;
  if (!isGit) {
    health = { id: 'health', checks: ['commits', 'bigFiles', 'branches', 'worktrees', 'clean'].map((id) => check(id, 'na', 'no-git')), findings: [] };
  } else {
    const parts = [checkCommits(root, run), checkBigFiles(root, run), checkBranches(root, run, now), checkWorktrees(root, run, now), checkClean(root, run)];
    health = { id: 'health', checks: parts.map((p) => p.status), findings: parts.flatMap((p) => p.findings) };
  }
  const mem = memoryChecks(root, opts);
  return { health, memory: { id: 'memory', checks: mem.checks, findings: mem.findings } };
}

module.exports = { analyze, findMemory, frontmatter, memoryFiles, VAGUE_RE };
