'use strict';
// Раздел «Сборка и выпуск» (этап 2). Только чтение файлов, git и запросы GET.
//
// Проверки: версия в двух местах; строка в InstallAll; версия в коде и последний тег;
// выпуск на GitHub не отстаёт от тегов (gh); CI последнего коммита зелёный (Gitea API,
// токен только из файла); main на ПК совпадает с Gitea. Без сети - «не проверено».

const path = require('path');
const { gitTags, FIXTURE_RE, VENDOR_RE } = require('../files');
const { finding, check, sectionResult } = require('../format');
const { section } = require('../sections');
const { register } = require('../messages');
const { ctxOf } = require('../context');
const { runSync } = require('../run');
const { versionSources, compare, cmpVersion } = require('../versions');
const { githubRepos, isPublished, giteaRepo, headSha, currentBranch } = require('../repo');

register({
  messages: {
    'build.tag.behind': {
      ru: { title: 'Версия в коде {version} меньше последнего тега {tag}', why: 'Номер версии откатился: установщик и «О программе» покажут старую версию.', fix: 'Поднять версию в коде до {tag} или выше.' },
      en: { title: 'Code version {version} is lower than the last tag {tag}', why: 'The version went backwards: the installer and About show an old number.', fix: 'Raise the code version to {tag} or higher.' },
    },
    'build.release.missing': {
      ru: { title: 'На GitHub нет ни одного выпуска (последний тег {tag})', why: 'Теги есть, а скачать готовую сборку негде.', fix: 'Выпустить {tag} скриптом публикации и release.ps1.' },
      en: { title: 'No release on GitHub (last tag {tag})', why: 'There are tags but nowhere to download a build.', fix: 'Release {tag} with the publish script and release.ps1.' },
    },
    'build.release.behind': {
      ru: { title: 'GitHub отстаёт: выпуск {github}, последний тег {tag}', why: 'На GitHub лежит старая версия, а новая только на ПК и в Gitea.', fix: 'Выложить {tag}: tools/publish_github.sh {tag} и выпуск.' },
      en: { title: 'GitHub is behind: release {github}, last tag {tag}', why: 'GitHub has an old version, the new one is only on the PC and Gitea.', fix: 'Publish {tag}: tools/publish_github.sh {tag} and a release.' },
    },
    'build.ci.missing': {
      ru: { title: 'Нет проверок CI', why: 'Проект выложен, а тесты на сервере не гоняются: поломка заметна только руками.', fix: 'Добавить .gitea/workflows/ci.yml (runs-on: windows) по образцу соседних репо.' },
      en: { title: 'No CI checks', why: 'The project is published but tests do not run on the server; breakage is found only by hand.', fix: 'Add .gitea/workflows/ci.yml (runs-on: windows) like the neighbour repos.' },
    },
    'build.ci.red': {
      ru: { title: 'CI последнего коммита красный ({state})', why: 'Последний коммит не прошёл проверки на Gitea.', fix: 'Открыть Actions на Gitea, починить упавший шаг.' },
      en: { title: 'CI of the last commit is red ({state})', why: 'The last commit failed the checks on Gitea.', fix: 'Open Actions on Gitea and fix the failed step.' },
    },
    'build.push.behind': {
      ru: { title: 'Ветка {branch} не совпадает с Gitea', why: 'На ПК есть коммиты, которых нет на сервере (или наоборот): их легко потерять.', fix: 'git push origin {branch} (или git pull, если новее сервер).' },
      en: { title: 'Branch {branch} differs from Gitea', why: 'The PC has commits the server does not (or the other way round); they are easy to lose.', fix: 'git push origin {branch} (or git pull if the server is newer).' },
    },
  },
  checks: {
    tag: { ru: 'Версия в коде и последний тег', en: 'Code version and the last tag' },
    release: { ru: 'Выпуск на GitHub не отстаёт', en: 'GitHub release is up to date' },
    ci: { ru: 'CI последнего коммита', en: 'CI of the last commit' },
    sync: { ru: 'ПК и Gitea совпадают', en: 'PC and Gitea match' },
  },
  notes: {
    unreleased: { ru: 'версия {version} ещё не выпущена', en: 'version {version} is not released yet' },
    'no-gh': { ru: 'gh не установлен или не вошёл', en: 'gh is not installed or not logged in' },
    'no-gitea': { ru: 'нет remote на Gitea', en: 'no Gitea remote' },
    'no-token': { ru: 'нет файла токена Gitea', en: 'no Gitea token file' },
    'ci-none': { ru: 'для этого коммита проверок не было', en: 'no checks ran for this commit' },
    'ci-pending': { ru: 'проверки ещё идут', en: 'checks are still running' },
    'no-ci': { ru: 'проверок CI нет', en: 'no CI checks' },
    'network-off': { ru: 'сеть выключена в быстрой оценке', en: 'network is off in the quick score' },
    'detached': { ru: 'HEAD не на ветке', en: 'HEAD is not on a branch' },
  },
});

function checkVersions(sources) {
  const { pairs, problems } = compare(sources);
  if (pairs === 0) return { status: check('version', 'na', 'no-pair'), findings: [] };
  const found = problems.map((p) => finding(p.level, p.rule, {
    file: p.at.file,
    line: p.at.line,
    params: { got: p.at.version, want: p.other.version, other: `${p.other.file}:${p.other.line}` },
  }));
  return { status: check('version', found.length ? 'fail' : 'ok'), findings: found };
}

function isInstallable(ctx) {
  const files = ctx.files;
  if (files.some((f) => /\.(iss|nsi)$/i.test(f) && !FIXTURE_RE.test(f))) return true;
  for (const f of files.filter((x) => path.posix.basename(x) === 'package.json' && !FIXTURE_RE.test(x) && !VENDOR_RE.test(x))) {
    if (/"nsis"|"portable"|electron-builder/.test(ctx.read(f) || '')) return true;
  }
  return false;
}

function checkInstallAll(ctx, tags, opts) {
  if (!isInstallable(ctx)) return { status: check('installall', 'na', 'no-installer'), findings: [] };
  if (tags.length === 0) return { status: check('installall', 'na', 'not-released'), findings: [] };
  const fs = require('fs');
  let list = null;
  try { list = opts.installAllFile ? fs.readFileSync(opts.installAllFile, 'utf8') : null; } catch { list = null; }
  if (list === null) return { status: check('installall', 'skip', 'no-installall'), findings: [] };
  const repos = githubRepos(ctx.root, ctx.files).map((r) => r.name);
  if (repos.length === 0) return { status: check('installall', 'skip', 'no-repo-name'), findings: [] };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const listed = (name) => new RegExp(`Repo\\s*=\\s*'${esc(name)}'`, 'i').test(list);
  if (repos.some(listed)) return { status: check('installall', 'ok'), findings: [] };
  return { status: check('installall', 'fail'), findings: [finding('B', 'rules.installall', { params: { repo: repos.join(', ') } })] };
}

function semverTags(tags) {
  return tags.map((t) => t.match(/^v?(\d+\.\d+(?:\.\d+)?)$/)).filter(Boolean).map((m) => m[1]);
}

function maxVersion(list) {
  return list.slice().sort(cmpVersion).pop() || null;
}

// Самая новая версия программы среди package.json / .csproj / pyproject: у Paint две
// версии (C# 1.36 и Electron 1.21), а тег ставится по старшей.
function appVersion(sources) {
  return maxVersion(sources.filter((s) => s.kind === 'app' && !s.init).map((s) => s.version));
}

function checkTag(ctx, tags, sources) {
  if (!ctx.git) return { status: check('tag', 'na', 'no-git'), findings: [] };
  const sv = semverTags(tags);
  if (sv.length === 0) return { status: check('tag', 'na', 'not-released'), findings: [] };
  const last = maxVersion(sv);
  const ver = appVersion(sources);
  if (!ver) return { status: check('tag', 'na', 'no-versions'), findings: [] };
  const c = cmpVersion(ver, last);
  if (c < 0) return { status: check('tag', 'fail'), findings: [finding('B', 'build.tag.behind', { params: { version: ver, tag: `v${last}` } })] };
  if (c > 0) return { status: check('tag', 'ok', 'unreleased', { version: ver }), findings: [] };
  return { status: check('tag', 'ok'), findings: [] };
}

function defaultFetch(url, tokenFile) {
  const r = runSync(process.execPath, [path.join(__dirname, '..', 'netget.js'), url, tokenFile || ''], { timeout: 15000 });
  try { return JSON.parse(r.stdout); } catch { return { error: r.error || 'no answer' }; }
}

function checkRelease(ctx, tags, published, run, opts) {
  if (!published) return { status: check('release', 'na', 'not-published'), findings: [] };
  const sv = semverTags(tags);
  if (sv.length === 0) return { status: check('release', 'na', 'not-released'), findings: [] };
  if (opts.network === false) return { status: check('release', 'skip', 'network-off'), findings: [] };
  const repo = githubRepos(ctx.root, ctx.files)[0];
  const r = run('gh', ['release', 'list', '-R', `${repo.owner}/${repo.name}`, '--limit', '30', '--exclude-drafts', '--json', 'tagName'], { timeout: 30000 });
  if (r.error) return { status: check('release', 'skip', 'no-gh'), findings: [] };
  let list = null;
  try { list = JSON.parse(r.stdout); } catch { list = null; }
  if (r.code !== 0 || !Array.isArray(list)) return { status: check('release', 'skip', 'no-network'), findings: [] };
  const last = maxVersion(sv);
  const rel = maxVersion(semverTags(list.map((x) => String(x.tagName))));
  if (!rel) return { status: check('release', 'fail'), findings: [finding('B', 'build.release.missing', { params: { tag: `v${last}` } })] };
  if (cmpVersion(rel, last) < 0) {
    return { status: check('release', 'fail'), findings: [finding('B', 'build.release.behind', { params: { github: `v${rel}`, tag: `v${last}` } })] };
  }
  return { status: check('release', 'ok'), findings: [] };
}

function checkCi(ctx, published, opts) {
  const workflows = ctx.files.filter((f) => /^\.(gitea|github)\/workflows\/[^/]+\.ya?ml$/i.test(f));
  if (workflows.length === 0) {
    if (published) return { status: check('ci', 'fail'), findings: [finding('V', 'build.ci.missing')] };
    return { status: check('ci', 'na', 'no-ci'), findings: [] };
  }
  if (!ctx.git) return { status: check('ci', 'skip', 'no-git'), findings: [] };
  const gitea = giteaRepo(ctx.root);
  if (!gitea) return { status: check('ci', 'skip', 'no-gitea'), findings: [] };
  if (opts.network === false) return { status: check('ci', 'skip', 'network-off'), findings: [] };
  const fs = require('fs');
  if (!opts.giteaTokenFile || !fs.existsSync(opts.giteaTokenFile)) return { status: check('ci', 'skip', 'no-token'), findings: [] };
  const sha = headSha(ctx.root);
  const fetchJson = opts.fetchJson || defaultFetch;
  const r = fetchJson(`${gitea.base}/api/v1/repos/${gitea.owner}/${gitea.name}/commits/${sha}/status`, opts.giteaTokenFile);
  if (!r || r.error || r.status !== 200 || !r.body) return { status: check('ci', 'skip', 'no-network'), findings: [] };
  const { state } = r.body;
  const count = Number(r.body.total_count) || (Array.isArray(r.body.statuses) ? r.body.statuses.length : 0);
  if (count === 0) return { status: check('ci', 'skip', 'ci-none'), findings: [] };
  if (state === 'success') return { status: check('ci', 'ok'), findings: [] };
  if (state === 'pending') return { status: check('ci', 'skip', 'ci-pending'), findings: [] };
  return { status: check('ci', 'fail'), findings: [finding('B', 'build.ci.red', { params: { state: String(state) } })] };
}

function checkSync(ctx, run, opts) {
  if (!ctx.git) return { status: check('sync', 'na', 'no-git'), findings: [] };
  const gitea = giteaRepo(ctx.root);
  if (!gitea) return { status: check('sync', 'na', 'no-gitea'), findings: [] };
  if (opts.network === false) return { status: check('sync', 'skip', 'network-off'), findings: [] };
  const branch = currentBranch(ctx.root);
  if (!branch) return { status: check('sync', 'skip', 'detached'), findings: [] };
  const r = run('git', ['ls-remote', gitea.remote, `refs/heads/${branch}`], { cwd: ctx.root, timeout: 15000 });
  if (r.error || r.code !== 0) return { status: check('sync', 'skip', 'no-network'), findings: [] };
  const remote = (r.stdout.split(/\s+/)[0] || '').trim();
  if (remote && remote === headSha(ctx.root)) return { status: check('sync', 'ok'), findings: [] };
  return { status: check('sync', 'fail'), findings: [finding('V', 'build.push.behind', { params: { branch } })] };
}

// opts: { ctx, run, network (false - без сети), installAllFile, giteaTokenFile, fetchJson }
function analyze(root, opts = {}) {
  const ctx = ctxOf(root, opts);
  const run = opts.run || runSync;
  const tags = ctx.git ? gitTags(root) : [];
  const published = isPublished(root, ctx.files);
  const sources = versionSources(root, ctx.files);
  const parts = [
    checkVersions(sources),
    checkInstallAll(ctx, tags, opts),
    checkTag(ctx, tags, sources),
    checkRelease(ctx, tags, published, run, opts),
    checkCi(ctx, published, opts),
    checkSync(ctx, run, opts),
  ];
  const s = section('build');
  return sectionResult('build', s.weight, parts.map((p) => p.status), parts.flatMap((p) => p.findings));
}

module.exports = { analyze, checkVersions, checkInstallAll, isInstallable, semverTags, appVersion, checkTag, checkRelease, checkCi, checkSync };
