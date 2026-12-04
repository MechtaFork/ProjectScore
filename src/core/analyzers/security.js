'use strict';
// Раздел «Безопасность и личное» (этап 2). Только чтение файлов и git.
//
// Проверки: секреты и токены в файлах и в ИСТОРИИ git; личное (почта, адрес домашней сети,
// путь X:\Drive\<имя>, фамилия, номер Steam) в файлах и особенно в ветке github-main,
// которая уходит на GitHub; уязвимые пакеты (npm audit, pip-audit, dotnet list package
// --vulnerable). Нет инструмента или сети - «не проверено», а не ошибка.

const path = require('path');
const fs = require('fs');
const { FIXTURE_RE, VENDOR_RE } = require('../files');
const { finding, check, sectionResult } = require('../format');
const { section } = require('../sections');
const { register } = require('../messages');
const { ctxOf } = require('../context');
const { runSync } = require('../run');
const priv = require('../private');
const { isPublished, branchExists, githubRefs } = require('../repo');

const IGNORE_MARK = 'projectscore: ignore';
const MAX_SCAN = 1024 * 1024;
const LOCK_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'packages.lock.json', 'pipfile.lock', 'uv.lock']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.bmp', '.svgz', '.mp3', '.wav', '.ogg', '.flac', '.mp4',
  '.webm', '.mov', '.zip', '.7z', '.rar', '.gz', '.exe', '.dll', '.pdb', '.so', '.pt', '.pth', '.onnx', '.bin', '.npz', '.npy', '.pkl',
  '.ttf', '.otf', '.woff', '.woff2', '.scs', '.blend', '.glb', '.fbx', '.dds', '.pdf', '.msix', '.wasm', '.data', '.h5']);

// Шаблоны секретов. Имена сервисов - в сообщении находки.
const SECRETS = [
  // Ключ AWS стоит отдельно; внутри длинного base64 (сетки моделей .glb.js Хаба, MechLab, GoingBoy) AKIA... - просто
  // буквы данных (П-436): по краям ключа не должно быть символов base64.
  { kind: 'AWS', re: /(?<![A-Za-z0-9+/])AKIA[0-9A-Z]{16}(?![A-Za-z0-9+/=])/ },
  { kind: 'GitHub', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/ },
  { kind: 'Anthropic', re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { kind: 'OpenAI', re: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{32,}/ },
  { kind: 'Google', re: /AIza[0-9A-Za-z_-]{35}/ },
  { kind: 'Telegram', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/ },
  { kind: 'Slack', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { kind: 'private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/ },
];
// То же для git log -G (POSIX ERE, без \b и опережающих проверок).
const SECRETS_ERE = 'AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50}|sk-ant-[A-Za-z0-9_-]{20}|sk-(proj-)?[A-Za-z0-9_-]{32}' // projectscore: ignore (шаблоны, не секрет)
  + '|AIza[0-9A-Za-z_-]{35}|[0-9]{8,10}:AA[A-Za-z0-9_-]{33}|xox[abprs]-[A-Za-z0-9-]{10}|BEGIN [A-Z ]*PRIVATE KEY';
// Пароль или ключ, записанный прямо в коде: имя переменной + длинная случайная строка.
const ASSIGN_RE = /\b(?:api[_-]?key|secret|token|passw(?:or)?d|pwd|auth[_-]?key)\w*["']?\s*[:=]\s*["']([^"'\s]{16,})["']/i;
const PLACEHOLDER_RE = /^(?:x{3,}|\*{3,}|your|example|changeme|placeholder|dummy|fake|test|sample|<|\$\{|%|\{\{)|example|xxxx|process\.env|getenv/i;

const KIND_NAMES = {
  lan: { ru: 'адрес домашней сети 192.168.*', en: 'home network address 192.168.*' },
  drive: { ru: 'путь к личной папке на диске', en: 'path to the personal folder on disk' },
  name: { ru: 'фамилия', en: 'surname' },
  path: { ru: 'личный путь', en: 'personal path' },
  email: { ru: 'почта', en: 'email' },
  steam: { ru: 'номер Steam', en: 'Steam id' },
};

register({
  messages: {
    'security.secret': {
      ru: { title: 'Секрет в файле: {kind}', why: 'Ключ или токен в коде виден всем, у кого есть репозиторий, и остаётся в истории git.', fix: 'Отозвать ключ, вынести его в файл вне репозитория или переменную окружения.' },
      en: { title: 'Secret in a file: {kind}', why: 'A key or token in the code is visible to everyone with the repository and stays in git history.', fix: 'Revoke the key and move it to a file outside the repository or an environment variable.' },
    },
    'security.secretHistory': {
      ru: { title: 'Секрет в истории git: {kind} (коммит {commit})', why: 'Из файла убрали, но в истории ключ остался: кто склонирует репо, тот его найдёт.', fix: 'Отозвать ключ; если репо уходит на GitHub - вычистить историю (filter-branch) перед публикацией.' },
      en: { title: 'Secret in git history: {kind} (commit {commit})', why: 'It was removed from the file, but the key stays in history for everyone who clones the repo.', fix: 'Revoke the key; if the repo goes to GitHub, clean the history (filter-branch) before publishing.' },
    },
    'security.assigned': {
      ru: { title: 'Похоже на пароль или ключ прямо в коде', why: 'Длинная случайная строка в переменной с именем key/token/password - обычно настоящий секрет.', fix: 'Проверить; если секрет - вынести из кода. Если нет - пометить строку «projectscore: ignore».' },
      en: { title: 'Looks like a password or key in the code', why: 'A long random string in a variable named key/token/password is usually a real secret.', fix: 'Check it; if it is a secret, move it out of the code. If not, mark the line "projectscore: ignore".' },
    },
    'security.personal': {
      ru: { title: 'Личное в файлах: {kind} ({count})', why: 'Личное не должно попадать в код: проект уходит на GitHub, а скрипт публикации чистит не всё.', fix: 'Заменить нейтральным примером или брать из настроек (строки: {lines}).' },
      en: { title: 'Personal data in files: {kind} ({count})', why: 'Personal data does not belong in the code: the project goes to GitHub and the publish script does not clean everything.', fix: 'Replace with a neutral example or read it from settings (lines: {lines}).' },
    },
    'security.githubPersonal': {
      ru: { title: 'Личное в ветке {branch}: {kind}', why: 'Ветка github-main - это то, что лежит на GitHub. Личное там видно всем.', fix: 'Убрать в main, пересобрать ветку скриптом публикации, проверить историю и теги на GitHub.' },
      en: { title: 'Personal data in the {branch} branch: {kind}', why: 'The github-main branch is what lives on GitHub. Personal data there is public.', fix: 'Remove it in main, rebuild the branch with the publish script, check history and tags on GitHub.' },
    },
    'security.githubAuthor': {
      ru: { title: 'Личное в авторах коммитов {branch}: {kind}', why: 'Почта или имя автора коммита на GitHub видны всем.', fix: 'Пересобрать github-main скриптом публикации (он переписывает авторов).' },
      en: { title: 'Personal data in {branch} commit authors: {kind}', why: 'Commit author email or name on GitHub is public.', fix: 'Rebuild github-main with the publish script (it rewrites authors).' },
    },
    'security.audit': {
      ru: { title: 'Уязвимые пакеты ({tool}): {summary}', why: 'В зависимостях есть известные уязвимости.', fix: 'Обновить пакеты ({tool}); посмотреть, какие из них попадают в сборку.' },
      en: { title: 'Vulnerable packages ({tool}): {summary}', why: 'Dependencies have known vulnerabilities.', fix: 'Update the packages ({tool}); check which of them get into the build.' },
    },
  },
  checks: {
    secrets: { ru: 'Секреты в файлах', en: 'Secrets in files' },
    history: { ru: 'Секреты в истории git', en: 'Secrets in git history' },
    personal: { ru: 'Личное в файлах', en: 'Personal data in files' },
    github: { ru: 'Личное в том, что уходит на GitHub', en: 'Personal data in what goes to GitHub' },
    npmAudit: { ru: 'Уязвимые пакеты npm', en: 'Vulnerable npm packages' },
    pipAudit: { ru: 'Уязвимые пакеты Python', en: 'Vulnerable Python packages' },
    dotnetAudit: { ru: 'Уязвимые пакеты NuGet', en: 'Vulnerable NuGet packages' },
  },
  notes: {
    'history-timeout': { ru: 'история слишком большая, не успел за отведённое время', en: 'history too big, did not finish in time' },
    'no-github-branch': { ru: 'нет ветки github-main', en: 'no github-main branch' },
    'history-too-big': { ru: 'история слишком большая - не прочитана', en: 'history too big - not read' },
    'history-partial': { ru: 'история большая - прочитана не вся', en: 'history big - read only in part' },
    'history-error': { ru: 'git не смог прочитать историю', en: 'git could not read the history' },
    'no-npm': { ru: 'нет package-lock.json', en: 'no package-lock.json' },
    'no-python-deps': { ru: 'нет requirements.txt или pyproject.toml', en: 'no requirements.txt or pyproject.toml' },
    'no-pip-audit': { ru: 'pip-audit не установлен', en: 'pip-audit is not installed' },
    'no-dotnet': { ru: 'нет проектов .csproj', en: 'no .csproj projects' },
    'no-restore': { ru: 'пакеты не восстановлены (нет obj/project.assets.json)', en: 'packages not restored (no obj/project.assets.json)' },
    'audit-off': { ru: 'выключено в быстрой оценке', en: 'off in the quick score' },
  },
});

function entropy(s) {
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
  let e = 0;
  for (const n of freq.values()) { const p = n / s.length; e -= p * Math.log2(p); }
  return e;
}

// Строка похожа на настоящий секрет в присваивании.
function assignedSecret(line) {
  const m = line.match(ASSIGN_RE);
  if (!m) return false;
  const v = m[1];
  if (PLACEHOLDER_RE.test(v)) return false;
  if (!/[0-9]/.test(v) || !/[A-Za-z]/.test(v)) return false;
  // Набор символов (алфавит) - не секрет: TOKEN_CHARS = "0123...xyz_".
  if (/0123456789|abcdefghij|ABCDEFGHIJ/.test(v)) return false;
  return entropy(v) >= 3.5;
}

function scannable(f) {
  if (FIXTURE_RE.test(f) || VENDOR_RE.test(f)) return false;
  const base = path.posix.basename(f).toLowerCase();
  if (LOCK_FILES.has(base) || base.endsWith('.min.js')) return false;
  return !BINARY_EXT.has(path.posix.extname(base));
}

function secretKind(line) {
  for (const s of SECRETS) if (s.re.test(line)) return s.kind;
  return null;
}

function shortList(nums) {
  return nums.slice(0, 5).join(', ') + (nums.length > 5 ? ', ...' : '');
}

// Секреты и личное в текущих файлах.
function scanFiles(ctx, pats, published) {
  const findings = [];
  const current = new Set();
  for (const f of ctx.files.filter(scannable)) {
    const text = ctx.read(f);
    if (text === null || text.length > MAX_SCAN) continue;
    const ls = text.split(/\r\n|\n|\r/);
    let secretAt = null;
    let assignAt = null;
    const personal = new Map();
    for (let i = 0; i < ls.length; i++) {
      const s = ls[i];
      if (s.includes(IGNORE_MARK) || s.length > 4000) continue;
      const kind = secretKind(s);
      if (kind) {
        current.add(`${f}|${kind}`);
        if (!secretAt) secretAt = { line: i + 1, kind };
      } else if (!assignAt && assignedSecret(s)) {
        assignAt = i + 1;
      }
      for (const p of pats) {
        if (!p.re.test(s)) continue;
        const list = personal.get(p.kind) || [];
        list.push(i + 1);
        personal.set(p.kind, list);
      }
    }
    if (secretAt) findings.push(finding('A', 'security.secret', { file: f, line: secretAt.line, params: { kind: secretAt.kind } }));
    if (assignAt) findings.push(finding('B', 'security.assigned', { file: f, line: assignAt }));
    for (const [kind, at] of personal) {
      findings.push(finding(published ? 'B' : 'V', 'security.personal', {
        file: f, line: at[0], params: { kind: KIND_NAMES[kind], count: at.length, lines: shortList(at) },
      }));
    }
  }
  return { findings, current };
}

// Секреты, которые остались только в истории git (во всех ветках и тегах).
function scanHistory(root, current, published, run) {
  const r = run('git', ['-c', 'core.quotepath=off', 'log', '--all', '-E', '-G', SECRETS_ERE, '-p', '-U0', '--no-color', '--no-ext-diff',
    '--format=@@@commit %h'], { cwd: root, timeout: 90000 });
  if (r.timedOut) return { status: 'skip', note: 'history-timeout', findings: [] };
  let text = r.stdout;
  let partial = false;
  if (r.error === 'ENOBUFS') {
    // Вывод больше буфера (Хаб: > 64 МБ) - по одному коммиту (ревью 30.10, Б12: раньше писалось «не git-репозиторий»).
    const list = run('git', ['log', '--all', '-E', '-G', SECRETS_ERE, '--format=%h'], { cwd: root, timeout: 90000 });
    if (list.timedOut || list.error || list.code !== 0) return { status: 'skip', note: 'history-too-big', findings: [] };
    const parts = [];
    const t0 = Date.now();
    for (const h of list.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      if (Date.now() - t0 > 120000) { partial = true; break; }
      const one = run('git', ['-c', 'core.quotepath=off', 'log', '-1', '-E', '-G', SECRETS_ERE, '-p', '-U0', '--no-color', '--no-ext-diff', '--format=@@@commit %h', h], { cwd: root, timeout: 30000 });
      if (one.error || one.code !== 0) { partial = true; continue; }
      parts.push(one.stdout);
    }
    text = parts.join('\n');
  } else if (r.error || r.code !== 0) {
    return { status: 'skip', note: /not a git repository/i.test(r.stderr || '') ? 'no-git' : 'history-error', findings: [] };
  }
  const seen = new Set();
  const findings = [];
  let commit = '';
  let file = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('@@@commit ')) { commit = line.slice(10).trim(); continue; }
    if (line.startsWith('+++ ')) { file = line.replace(/^\+\+\+ (b\/)?/, '').trim(); continue; }
    if (!line.startsWith('+') || line.includes(IGNORE_MARK)) continue;
    if (!scannable(file)) continue;
    const kind = secretKind(line);
    if (!kind) continue;
    const key = `${file}|${kind}`;
    if (current.has(key) || seen.has(key)) continue;
    seen.add(key);
    findings.push(finding(published ? 'A' : 'B', 'security.secretHistory', { file, params: { kind, commit } }));
  }
  if (findings.length) return { status: 'fail', findings };
  return partial ? { status: 'skip', note: 'history-partial', findings } : { status: 'ok', findings };
}

// Ветка github-main: файлы и авторы коммитов.
function scanGithubBranch(root, marks, pats, run, refs = ['github-main']) {
  const findings = [];
  for (const ref of refs) findings.push(...scanRef(root, marks, pats, run, ref));
  return findings;
}

function scanRef(root, marks, pats, run, ref) {
  const findings = [];
  const r = run('git', ['-c', 'core.quotepath=off', 'grep', '-I', '-n', '-i', '-E', priv.ere(marks), ref, '--'], { cwd: root, timeout: 60000 });
  const perFile = new Map();
  if (r.code === 0) {
    for (const line of r.stdout.split(/\r?\n/)) {
      if (!line.startsWith(`${ref}:`)) continue;
      const m = line.slice(ref.length).match(/^:(.+?):(\d+):(.*)$/);
      if (!m || !scannable(m[1]) || m[3].includes(IGNORE_MARK)) continue;
      const p = pats.find((x) => x.re.test(m[3]));
      if (!p || perFile.has(m[1])) continue;
      perFile.set(m[1], true);
      findings.push(finding('A', 'security.githubPersonal', { file: m[1], line: Number(m[2]), params: { kind: KIND_NAMES[p.kind], branch: ref } }));
    }
  }
  const who = [...marks.emails.map((e) => ({ kind: 'email', s: e.toLowerCase() })), ...marks.names.map((n) => ({ kind: 'name', s: n.toLowerCase() }))];
  if (who.length) {
    const a = run('git', ['log', ref, '--format=%an%x09%ae%x09%cn%x09%ce'], { cwd: root, timeout: 60000 });
    if (a.code === 0) {
      const text = a.stdout.toLowerCase();
      for (const w of who) {
        if (text.includes(w.s)) findings.push(finding('A', 'security.githubAuthor', { params: { kind: KIND_NAMES[w.kind], branch: ref } }));
      }
    }
  }
  return findings;
}

function summary(counts, order) {
  return order.filter((k) => counts[k] > 0).map((k) => `${k} ${counts[k]}`).join(', ');
}

function npmAudit(ctx, run) {
  const locks = ctx.own().filter((f) => path.posix.basename(f) === 'package-lock.json' && f.split('/').length <= 3);
  if (locks.length === 0) return { status: check('npmAudit', 'na', 'no-npm'), findings: [] };
  const total = { critical: 0, high: 0, moderate: 0, low: 0 };
  let answered = 0;
  for (const lock of locks) {
    const dir = path.join(ctx.root, path.posix.dirname(lock));
    const r = run('npm audit --json --package-lock-only --omit=dev', [], { cwd: dir, shell: true, timeout: 60000 });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { json = null; }
    if (!json || json.error || !json.metadata || !json.metadata.vulnerabilities) continue;
    answered++;
    for (const k of Object.keys(total)) total[k] += Number(json.metadata.vulnerabilities[k]) || 0;
  }
  if (answered === 0) return { status: check('npmAudit', 'skip', 'no-network'), findings: [] };
  const findings = [];
  const params = { tool: 'npm audit', summary: summary(total, ['critical', 'high', 'moderate', 'low']) };
  if (total.critical + total.high > 0) findings.push(finding('A', 'security.audit', { params }));
  else if (total.moderate > 0) findings.push(finding('B', 'security.audit', { params }));
  else if (total.low > 0) findings.push(finding('V', 'security.audit', { params }));
  return { status: check('npmAudit', findings.length ? 'fail' : 'ok'), findings };
}

function pipAudit(ctx, run) {
  const req = ctx.own().filter((f) => /(^|\/)(requirements[^/]*\.txt|pyproject\.toml)$/i.test(f) && f.split('/').length <= 2);
  if (req.length === 0) return { status: check('pipAudit', 'na', 'no-python-deps'), findings: [] };
  const reqTxt = req.find((f) => /requirements/i.test(f));
  const probe = run('pip-audit', ['--version'], { cwd: ctx.root, timeout: 15000 });
  if (probe.error || probe.code !== 0) return { status: check('pipAudit', 'skip', 'no-pip-audit'), findings: [] };
  const args = reqTxt ? ['-r', reqTxt, '-f', 'json', '--progress-spinner', 'off'] : ['-f', 'json', '--progress-spinner', 'off', '.'];
  const r = run('pip-audit', args, { cwd: ctx.root, timeout: 120000 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { json = null; }
  const deps = json && (Array.isArray(json) ? json : json.dependencies);
  if (!Array.isArray(deps)) return { status: check('pipAudit', 'skip', 'no-network'), findings: [] };
  const n = deps.reduce((a, d) => a + (Array.isArray(d.vulns) ? d.vulns.length : 0), 0);
  if (n === 0) return { status: check('pipAudit', 'ok'), findings: [] };
  return { status: check('pipAudit', 'fail'), findings: [finding('B', 'security.audit', { params: { tool: 'pip-audit', summary: String(n) } })] };
}

function dotnetAudit(ctx, run) {
  const projs = ctx.own().filter((f) => f.endsWith('.csproj'));
  if (projs.length === 0) return { status: check('dotnetAudit', 'na', 'no-dotnet'), findings: [] };
  const restored = projs.filter((f) => fs.existsSync(path.join(ctx.root, path.posix.dirname(f), 'obj', 'project.assets.json')));
  if (restored.length === 0) return { status: check('dotnetAudit', 'skip', 'no-restore'), findings: [] };
  const total = { Critical: 0, High: 0, Moderate: 0, Low: 0 };
  let answered = 0;
  for (const p of restored) {
    const r = run('dotnet', ['list', p, 'package', '--vulnerable', '--include-transitive', '--format', 'json'], { cwd: ctx.root, timeout: 90000 });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { json = null; }
    if (!json || !Array.isArray(json.projects)) continue;
    answered++;
    for (const pr of json.projects) {
      for (const fw of pr.frameworks || []) {
        for (const pkg of [...(fw.topLevelPackages || []), ...(fw.transitivePackages || [])]) {
          for (const v of pkg.vulnerabilities || []) if (total[v.severity] !== undefined) total[v.severity]++;
        }
      }
    }
  }
  if (answered === 0) return { status: check('dotnetAudit', 'skip', 'no-network'), findings: [] };
  const params = { tool: 'dotnet', summary: summary(total, ['Critical', 'High', 'Moderate', 'Low']) };
  const findings = [];
  if (total.Critical + total.High > 0) findings.push(finding('A', 'security.audit', { params }));
  else if (total.Moderate > 0) findings.push(finding('B', 'security.audit', { params }));
  else if (total.Low > 0) findings.push(finding('V', 'security.audit', { params }));
  return { status: check('dotnetAudit', findings.length ? 'fail' : 'ok'), findings };
}

// opts: { ctx, run, audit (false - без сети), steamDir }
function analyze(root, opts = {}) {
  const ctx = ctxOf(root, opts);
  const run = opts.run || runSync;
  const checks = [];
  const findings = [];
  const published = isPublished(root, ctx.files);
  const marks = ctx.git ? priv.markers(root, opts) : { names: [], paths: [], emails: [], steam: priv.steamIds(opts.steamDir) };
  const pats = priv.patterns(marks);

  const files = scanFiles(ctx, pats, published);
  const secretF = files.findings.filter((f) => f.rule === 'security.secret' || f.rule === 'security.assigned');
  const personalF = files.findings.filter((f) => f.rule === 'security.personal');
  findings.push(...secretF, ...personalF);
  checks.push(check('secrets', secretF.length ? 'fail' : 'ok'));

  if (!ctx.git) {
    checks.push(check('history', 'skip', 'no-git'));
  } else {
    const h = scanHistory(root, files.current, published, run);
    findings.push(...h.findings);
    checks.push(check('history', h.status, h.note));
  }
  checks.push(check('personal', personalF.length ? 'fail' : 'ok'));

  if (!published) {
    checks.push(check('github', 'na', 'not-published'));
  } else if (!ctx.git || (!githubRefs(root).length && !branchExists(root, 'github-main'))) {
    checks.push(check('github', 'skip', 'no-github-branch'));
  } else {
    // То, что на GitHub: ветки remote-tracking репозиториев GitHub (gh-Hub/main ...); локальная
    // github-main - только если их нет (ревью 30.10, Б14: брошенная локальная github-main = main).
    const refs = githubRefs(root);
    const g = scanGithubBranch(root, marks, pats, run, refs.length ? refs : ['github-main']);
    findings.push(...g);
    checks.push(check('github', g.length ? 'fail' : 'ok'));
  }

  for (const [id, fn] of [['npmAudit', npmAudit], ['pipAudit', pipAudit], ['dotnetAudit', dotnetAudit]]) {
    if (opts.audit === false) {
      const na = fn === npmAudit ? !ctx.own().some((f) => path.posix.basename(f) === 'package-lock.json')
        : fn === pipAudit ? !ctx.own().some((f) => /(^|\/)(requirements[^/]*\.txt|pyproject\.toml)$/i.test(f))
          : !ctx.own().some((f) => f.endsWith('.csproj'));
      checks.push(na ? check(id, 'na') : check(id, 'skip', 'audit-off'));
      continue;
    }
    const a = fn(ctx, run);
    findings.push(...a.findings);
    checks.push(a.status);
  }

  const s = section('security');
  return sectionResult('security', s.weight, checks, findings);
}

module.exports = { analyze, assignedSecret, entropy, secretKind, scannable, scanHistory, SECRETS, KIND_NAMES };
