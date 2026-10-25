'use strict';
// Раздел «Оформление» и «наши правила» (этап 1). Только чтение файлов и git tag -l.
//
// Проверки: README EN+RU, шапка README (значки одной строкой, Built with Claude Code,
// пустая строка, абзац авторства), лицензия, CHANGELOG на каждую версию, длинные тире,
// упоминания закрытого сервиса донатов, версия в двух местах, строка в InstallAll.

const fs = require('fs');
const path = require('path');
const { listFiles, gitTags, readText, lines, FIXTURE_RE, VENDOR_RE } = require('../files');
const { finding, check, sectionResult } = require('../format');
const { section } = require('../sections');
const { versionSources, compare } = require('../versions');

const BADGE_RE = /\[!\[([^\]]*)\]\(([^)\s]*)[^)]*\)\]\(([^)\s]*)[^)]*\)/g;
const LONG_DASH = '\u2014';
const IGNORE_MARK = 'projectscore: ignore';
// Имя сервиса донатов собрано из кусков, чтобы правило не ловило само себя.
const DONATE_RE = new RegExp(['ko', '[-_ ]?', 'fi'].join(''), 'i');
const TEXT_EXT = new Set(['.md', '.txt', '.html', '.htm', '.yml', '.yaml', '.json', '.js', '.cjs', '.mjs', '.ts',
  '.py', '.cs', '.xaml', '.lua', '.iss', '.nsi', '.ps1', '.sh', '.bat', '.cmd', '.css', '.toml', '.cfg', '.ini', '.sii']);
const AUTHOR_KEY = 'Claude (Anthropic)';
const CYR_RE = /[\u0400-\u04FF]/g;
const LAT_RE = /[A-Za-z]/g;

function cyrShare(text) {
  const c = (text.match(CYR_RE) || []).length;
  const l = (text.match(LAT_RE) || []).length;
  return c + l === 0 ? 0 : c / (c + l);
}

// Язык текста Markdown по самим словам: значки, адреса ссылок, код и HTML не считаются.
function langOf(text) {
  const prose = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(BADGE_RE, ' ')
    .replace(/\]\([^)]*\)/g, '] ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ');
  return cyrShare(prose) > 0.5 ? 'ru' : 'en';
}

// Строки вне блоков кода ``` (номер строки с 1).
function proseLines(ls) {
  const out = [];
  let fence = false;
  for (let i = 0; i < ls.length; i++) {
    if (/^\s*(```|~~~)/.test(ls[i])) { fence = !fence; continue; }
    if (!fence) out.push({ n: i + 1, s: ls[i] });
  }
  return out;
}

function badgesOf(s) {
  const out = [];
  BADGE_RE.lastIndex = 0;
  let m;
  while ((m = BADGE_RE.exec(s)) !== null) out.push({ alt: m[1], img: m[2], href: m[3] });
  return out;
}

function isBuiltWith(b) {
  const all = `${b.alt} ${b.img} ${b.href}`.toLowerCase();
  return all.includes('claude') && (all.includes('claude-code') || all.includes('claude_code') || all.includes('claude code'));
}

function isStatus(b) {
  return /^status\b/i.test(b.alt) || /badge\/status-/i.test(b.img);
}

// Шапка одного README. lang - язык файла ('ru' | 'en').
function checkHeader(file, text, lang) {
  const found = [];
  const ls = lines(text);
  const prose = proseLines(ls);
  const badgeLines = prose.filter((p) => badgesOf(p.s).length > 0);
  if (badgeLines.length === 0) {
    found.push(finding('B', 'docs.badges.missing', { file }));
  } else {
    if (badgeLines.length > 1) {
      found.push(finding('V', 'docs.badges.split', { file, line: badgeLines[1].n, params: { count: badgeLines.length } }));
    }
    const all = badgeLines.flatMap((p) => badgesOf(p.s));
    const bw = all.findIndex(isBuiltWith);
    if (bw < 0) found.push(finding('B', 'docs.badges.builtWith', { file, line: badgeLines[0].n }));
    else if (bw !== all.length - 1) found.push(finding('V', 'docs.badges.builtWithLast', { file, line: badgeLines[0].n }));
    if (!all.some(isStatus)) found.push(finding('V', 'docs.badges.status', { file, line: badgeLines[0].n }));
  }

  const authorIdx = ls.findIndex((s) => s.includes(AUTHOR_KEY));
  const lastBadge = badgeLines.length ? badgeLines[badgeLines.length - 1].n : null;
  if (lastBadge !== null) {
    const next = ls[lastBadge] === undefined ? '' : ls[lastBadge];
    const authorOnBadgeLine = authorIdx === lastBadge - 1 && ls[authorIdx].replace(BADGE_RE, '').includes(AUTHOR_KEY);
    if (authorOnBadgeLine || (next.trim() !== '' && authorIdx === lastBadge)) {
      found.push(finding('B', 'docs.author.sameParagraph', { file, line: authorIdx + 1 }));
    } else if (next.trim() !== '' && lastBadge < ls.length) {
      found.push(finding('B', 'docs.header.blank', { file, line: lastBadge }));
    }
  }
  if (authorIdx < 0) {
    found.push(finding('B', 'docs.author.missing', { file }));
  } else {
    const s = ls[authorIdx];
    const ru = langOf(s) === 'ru';
    if ((lang === 'ru') !== ru) found.push(finding('V', 'docs.author.lang', { file, line: authorIdx + 1 }));
  }
  return found;
}

// Пара README: английский и русский. Возвращает { files: [{file, lang}], findings, status }.
function checkReadme(root, files) {
  const top = files.filter((f) => !f.includes('/'));
  const pick = (name) => top.find((f) => f.toLowerCase() === name.toLowerCase());
  const main = pick('README.md');
  const ru = pick('README.ru.md');
  const en = pick('README.en.md');
  const out = { files: [], findings: [] };
  if (!main && !ru && !en) {
    out.findings.push(finding('A', 'docs.readme.missing'));
    return out;
  }
  if (main) {
    const text = readText(path.join(root, main)) || '';
    const mainLang = langOf(text);
    out.files.push({ file: main, lang: mainLang, text });
    const other = mainLang === 'ru' ? en : ru;
    if (other) {
      out.files.push({ file: other, lang: mainLang === 'ru' ? 'en' : 'ru', text: readText(path.join(root, other)) || '' });
    } else {
      const missingFile = mainLang === 'ru' ? 'README.en.md' : 'README.ru.md';
      out.findings.push(finding('B', 'docs.readme.lang', { file: main, params: { missing: mainLang === 'ru' ? 'EN' : 'RU', file: missingFile } }));
    }
  } else {
    const only = ru || en;
    out.files.push({ file: only, lang: ru ? 'ru' : 'en', text: readText(path.join(root, only)) || '' });
    out.findings.push(finding('B', 'docs.readme.lang', { file: only, params: { missing: ru ? 'EN' : 'RU', file: 'README.md' } }));
  }
  return out;
}

function hasLicense(files) {
  return files.some((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
}

function versionToken(v) {
  return new RegExp(`(^|[^0-9.])v?${v.replace(/\./g, '\\.')}(?![0-9]|\\.[0-9])`);
}

function checkChangelog(root, files, versions) {
  if (versions.length === 0) return { status: check('changelog', 'na', 'no-versions'), findings: [] };
  const logs = files.filter((f) => /(^|\/)changelog[^/]*\.md$/i.test(f) && !FIXTURE_RE.test(f) && !VENDOR_RE.test(f));
  if (logs.length === 0) {
    return { status: check('changelog', 'fail'), findings: [finding('B', 'docs.changelog.missing')] };
  }
  const headings = [];
  for (const f of logs) {
    const text = readText(path.join(root, f)) || '';
    for (const p of proseLines(lines(text))) if (/^\s*#{1,6}\s/.test(p.s)) headings.push(p.s);
  }
  const found = [];
  for (const v of versions) {
    if (!headings.some((h) => versionToken(v).test(h))) {
      found.push(finding('V', 'docs.changelog.version', { file: logs[0], params: { version: v } }));
    }
  }
  return { status: check('changelog', found.length ? 'fail' : 'ok'), findings: found };
}

// Длинные тире в текстах Markdown: одна находка на файл.
function checkDashes(root, files) {
  const found = [];
  for (const f of files) {
    if (!/\.md$/i.test(f) || FIXTURE_RE.test(f) || VENDOR_RE.test(f)) continue;
    const text = readText(path.join(root, f));
    if (text === null || !text.includes(LONG_DASH)) continue;
    const at = [];
    let count = 0;
    lines(text).forEach((s, i) => {
      if (s.includes(IGNORE_MARK)) return;
      const n = s.split(LONG_DASH).length - 1;
      if (n > 0) { count += n; at.push(i + 1); }
    });
    if (count === 0) continue;
    const shown = at.slice(0, 5).join(', ') + (at.length > 5 ? ', ...' : '');
    found.push(finding('V', 'rules.dash', { file: f, line: at[0], params: { count, lines: shown } }));
  }
  return found;
}

function checkDonations(root, files) {
  const found = [];
  for (const f of files) {
    if (FIXTURE_RE.test(f) || VENDOR_RE.test(f)) continue;
    if (/(^|\/)\.github\/funding\.ya?ml$/i.test(f)) {
      found.push(finding('B', 'rules.funding', { file: f }));
      continue;
    }
    if (!TEXT_EXT.has(path.posix.extname(f).toLowerCase())) continue;
    const text = readText(path.join(root, f));
    if (text === null || !DONATE_RE.test(text)) continue;
    const ls = lines(text);
    const i = ls.findIndex((s) => DONATE_RE.test(s) && !s.includes(IGNORE_MARK));
    if (i >= 0) found.push(finding('B', 'rules.donate', { file: f, line: i + 1 }));
  }
  return found;
}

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

// Имена репозитория на GitHub: tools/publish.conf (REPO=владелец/имя), скрипт публикации
// и все remote на github.com. У одной папки их бывает несколько (Хаб выкладывает пачку).
function githubRepoNames(root, files) {
  const out = [];
  for (const f of ['tools/publish.conf', 'tools/publish_github.sh', 'tools/publish-github.sh']) {
    if (!files.includes(f)) continue;
    const m = (readText(path.join(root, f)) || '').match(/^\s*REPO=["']?[\w.-]+\/([\w.-]+?)(?:\.git)?["']?\s*$/m);
    if (m) out.push(m[1]);
  }
  const cfg = readText(path.join(root, '.git', 'config')) || '';
  const re = /github\.com[/:][\w.-]+\/([\w.-]+?)(?:\.git)?\s*$/gm;
  let m;
  while ((m = re.exec(cfg)) !== null) out.push(m[1]);
  return [...new Set(out)];
}

function isInstallable(root, files) {
  if (files.some((f) => /\.(iss|nsi)$/i.test(f) && !FIXTURE_RE.test(f))) return true;
  for (const f of files.filter((x) => path.posix.basename(x) === 'package.json' && !FIXTURE_RE.test(x) && !VENDOR_RE.test(x))) {
    const text = readText(path.join(root, f)) || '';
    if (/"nsis"|"portable"|electron-builder/.test(text)) return true;
  }
  return false;
}

function checkInstallAll(root, files, tags, opts) {
  if (!isInstallable(root, files)) return { status: check('installall', 'na', 'no-installer'), findings: [] };
  if (tags.length === 0) return { status: check('installall', 'na', 'not-released'), findings: [] };
  const list = opts.installAllFile ? readText(opts.installAllFile) : null;
  if (list === null) return { status: check('installall', 'skip', 'no-installall'), findings: [] };
  const repos = githubRepoNames(root, files);
  if (repos.length === 0) return { status: check('installall', 'skip', 'no-repo-name'), findings: [] };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const listed = (name) => new RegExp(`Repo\\s*=\\s*'${esc(name)}'`, 'i').test(list);
  if (repos.some(listed)) return { status: check('installall', 'ok'), findings: [] };
  return { status: check('installall', 'fail'), findings: [finding('B', 'rules.installall', { params: { repo: repos.join(', ') } })] };
}

function semverTags(tags) {
  return tags.map((t) => t.match(/^v?(\d+\.\d+(?:\.\d+)?)$/)).filter(Boolean).map((m) => m[1]);
}

// opts: { installAllFile }
function analyze(root, opts = {}) {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`not a folder: ${root}`);
  const files = listFiles(root);
  const tags = gitTags(root);
  const checks = [];
  const findings = [];

  const readme = checkReadme(root, files);
  findings.push(...readme.findings);
  checks.push(check('readme', readme.findings.length ? 'fail' : 'ok'));

  if (readme.files.length === 0) {
    checks.push(check('header', 'skip', 'no-readme'));
  } else {
    const hf = readme.files.flatMap((r) => checkHeader(r.file, r.text, r.lang));
    findings.push(...hf);
    checks.push(check('header', hf.length ? 'fail' : 'ok'));
  }

  const lic = hasLicense(files);
  if (!lic) findings.push(finding('B', 'docs.license.missing'));
  checks.push(check('license', lic ? 'ok' : 'fail'));

  const sources = versionSources(root, files);
  const versions = [...new Set([...semverTags(tags), ...sources.filter((s) => s.kind === 'app' && !s.init).map((s) => s.version)])];
  const cl = checkChangelog(root, files, versions);
  findings.push(...cl.findings);
  checks.push(cl.status);

  const dashes = checkDashes(root, files);
  findings.push(...dashes);
  checks.push(check('dash', dashes.length ? 'fail' : 'ok'));

  const don = checkDonations(root, files);
  findings.push(...don);
  checks.push(check('donate', don.length ? 'fail' : 'ok'));

  const ver = checkVersions(sources);
  findings.push(...ver.findings);
  checks.push(ver.status);

  const ia = checkInstallAll(root, files, tags, opts);
  findings.push(...ia.findings);
  checks.push(ia.status);

  const s = section('docs');
  return sectionResult('docs', s.weight, checks, findings);
}

module.exports = { analyze, checkHeader, checkDashes, checkDonations, checkReadme, checkChangelog, checkVersions, checkInstallAll, githubRepoNames, isInstallable, cyrShare, langOf, badgesOf, semverTags };
