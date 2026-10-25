'use strict';
// Моды (этап 5): Teardown (Lua, info.txt, превью), ETS2/ATS (mod.json, workshop.json, иконка
// 276x162), MudRunner (WORKSHOP.md). Только чтение. Проверки оформления Мастерской идут в раздел
// «Оформление»: описание ru и en есть, ссылок на GitHub нет (решение Алексея 18.10), сервиса
// донатов нет, превью нужного размера и веса.

const fs = require('fs');
const path = require('path');
const { finding, check } = require('../format');
const { register } = require('../messages');

const GITHUB_RE = /github\.com|github\.io/i;
const DONATE_RE = new RegExp(['ko', '[-_ ]?', 'fi'].join(''), 'i');
const PREVIEW_MAX = 1024 * 1024;

register({
  messages: {
    'mods.noInfo': {
      ru: { title: 'Мод без info.txt: {mod}', why: 'Без info.txt игра не видит мод.', fix: 'Добавить {mod}/mod/info.txt (name, author, description, tags, preview).' },
      en: { title: 'Mod without info.txt: {mod}', why: 'Without info.txt the game does not see the mod.', fix: 'Add {mod}/mod/info.txt (name, author, description, tags, preview).' },
    },
    'mods.lang': {
      ru: { title: 'Описание мода {mod} не на двух языках: нет {missing}', why: 'Страница в Мастерской у модов Алексея - на русском и английском.', fix: 'Добавить {missing} описание (в источнике текстов мода, не руками в сгенерированном файле).' },
      en: { title: 'Mod {mod} description is not in two languages: {missing} is missing', why: 'Alexey\'s Workshop pages are in Russian and English.', fix: 'Add the {missing} description (in the mod text source, not by hand in a generated file).' },
    },
    'mods.github': {
      ru: { title: 'Ссылка на GitHub в тексте Мастерской: {mod}', why: 'Решение Алексея 18.10: в описаниях модов ссылок на GitHub нет.', fix: 'Убрать ссылку из текста мода.' },
      en: { title: 'GitHub link in a Workshop text: {mod}', why: 'Alexey\'s decision of 18.10: mod descriptions carry no GitHub links.', fix: 'Remove the link from the mod text.' },
    },
    'mods.donate': {
      ru: { title: 'Упоминание Ko-fi в тексте мода: {mod}', why: 'Ko-fi отменён 18.10.', fix: 'Убрать упоминание.' }, // projectscore: ignore
      en: { title: 'Ko-fi mentioned in a mod text: {mod}', why: 'Ko-fi was dropped on 18.10.', fix: 'Remove it.' }, // projectscore: ignore
    },
    'mods.preview': {
      ru: { title: 'Превью мода {mod}: {problem}', why: 'Мастерская Steam не принимает превью больше 1 МБ, а маленькая картинка выглядит мыльно.', fix: 'Сделать превью {want}.' },
      en: { title: 'Mod {mod} preview: {problem}', why: 'Steam Workshop refuses previews over 1 MB, and a small picture looks blurry.', fix: 'Make the preview {want}.' },
    },
    'mods.icon': {
      ru: { title: 'Иконка мода {mod} {size}, нужна 276x162', why: 'Менеджер модов ETS2/ATS показывает иконку ровно 276x162 - другая растягивается.', fix: 'Перерисовать mod_icon.jpg в 276x162.' },
      en: { title: 'Mod {mod} icon is {size}, 276x162 is needed', why: 'The ETS2/ATS Mod Manager shows the icon at exactly 276x162 - others get stretched.', fix: 'Redraw mod_icon.jpg at 276x162.' },
    },
  },
  checks: {
    modsInfo: { ru: 'Моды: info.txt у каждого', en: 'Mods: info.txt for each' },
    modsLang: { ru: 'Моды: описание ru и en', en: 'Mods: ru and en description' },
    modsLinks: { ru: 'Моды: без GitHub и донатов в текстах', en: 'Mods: no GitHub or donations in texts' },
    modsImages: { ru: 'Моды: превью и иконки нужного размера', en: 'Mods: previews and icons of the right size' },
  },
  notes: {
    'mods-kind': { ru: '{kind}, модов: {count}', en: '{kind}, mods: {count}' },
  },
});

// Размер картинки по заголовку (PNG, JPEG) без сторонних библиотек.
function imageSize(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), bytes: buf.length };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), bytes: buf.length };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

function parseInfo(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)$/);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

// Какие моды в проекте: { kind, mods: [{ name, dir, ... }] } или null.
function detect(ctx) {
  const files = ctx.own();
  const td = files.filter((f) => /^[^/]+\/mod\/(main\.lua|info\.txt)$/.test(f)).map((f) => f.split('/')[0]);
  if (td.length) return { kind: 'Teardown', mods: [...new Set(td)].sort().map((name) => ({ name, dir: `${name}/mod` })) };
  const scs = files.filter((f) => /^mods\/[^/]+\/mod\.json$/.test(f)).map((f) => f.split('/')[1]);
  if (scs.length) return { kind: 'ETS2/ATS', mods: scs.sort().map((name) => ({ name, dir: `mods/${name}` })) };
  if (files.includes('WORKSHOP.md') && files.some((f) => /^mods\/[^/]+\//.test(f))) {
    return { kind: 'MudRunner', mods: [...new Set(files.filter((f) => /^mods\/[^/]+\//.test(f)).map((f) => f.split('/')[1]))].sort().map((name) => ({ name, dir: `mods/${name}` })) };
  }
  return null;
}

function textChecks(name, text, findings) {
  if (GITHUB_RE.test(text)) findings.push(finding('B', 'mods.github', { params: { mod: name } }));
  if (DONATE_RE.test(text)) findings.push(finding('B', 'mods.donate', { params: { mod: name } }));
}

function teardown(ctx, mods, findings, stat) {
  for (const m of mods) {
    const infoFile = `${m.dir}/info.txt`;
    const text = ctx.read(infoFile);
    if (text === null) { findings.push(finding('B', 'mods.noInfo', { params: { mod: m.name } })); stat.info = false; continue; }
    const info = parseInfo(text);
    const missing = [!info.en_description && !info.description ? 'EN' : null, !info.ru_description ? 'RU' : null].filter(Boolean);
    if (missing.length) { findings.push(finding('V', 'mods.lang', { file: infoFile, params: { mod: m.name, missing: missing.join(', ') } })); stat.lang = false; }
    const before = findings.length;
    textChecks(m.name, [info.description, info.en_description, info.ru_description].join('\n'), findings);
    if (findings.length > before) stat.links = false;
    const prev = info.preview ? `${m.dir}/${info.preview}` : null;
    const size = prev && ctx.files.includes(prev) ? imageSize(path.join(ctx.root, prev)) : null;
    let problem = null;
    if (!prev || !ctx.files.includes(prev)) problem = { ru: 'нет файла превью', en: 'no preview file' };
    else if (!size) problem = { ru: 'не картинка PNG/JPEG', en: 'not a PNG/JPEG picture' };
    else if (size.bytes > PREVIEW_MAX) problem = { ru: `${(size.bytes / 1048576).toFixed(1).replace('.', ',')} МБ, больше 1 МБ`, en: `${(size.bytes / 1048576).toFixed(1)} MB, over 1 MB` };
    else if (Math.min(size.w, size.h) < 512) problem = { ru: `${size.w}x${size.h}, меньше 512`, en: `${size.w}x${size.h}, under 512` };
    if (problem) {
      findings.push(finding('V', 'mods.preview', { file: prev || infoFile, params: { mod: m.name, problem, want: { ru: 'JPEG до 1 МБ, сторона от 512 px', en: 'a JPEG up to 1 MB, side from 512 px' } } }));
      stat.images = false;
    }
  }
}

function scs(ctx, mods, findings, stat) {
  for (const m of mods) {
    const ws = ctx.read(`${m.dir}/workshop.json`);
    let json = null;
    try { json = ws ? JSON.parse(ws) : null; } catch { json = null; }
    const desc = ctx.read(`${m.dir}/description.txt`) || '';
    const has = (k) => json && Array.isArray(json[k]) && json[k].join('').trim().length > 0;
    const missing = [has('en') ? null : 'EN', has('ru') ? null : 'RU'].filter(Boolean);
    if (missing.length) { findings.push(finding('V', 'mods.lang', { file: `${m.dir}/workshop.json`, params: { mod: m.name, missing: missing.join(', ') } })); stat.lang = false; }
    const before = findings.length;
    textChecks(m.name, [desc, ws || ''].join('\n'), findings);
    if (findings.length > before) stat.links = false;
    const icon = `${m.dir}/mod_icon.jpg`;
    if (ctx.files.includes(icon)) {
      const s = imageSize(path.join(ctx.root, icon));
      if (!s || s.w !== 276 || s.h !== 162) {
        findings.push(finding('V', 'mods.icon', { file: icon, params: { mod: m.name, size: s ? `${s.w}x${s.h}` : '?' } }));
        stat.images = false;
      }
    }
  }
}

function mudrunner(ctx, findings, stat) {
  const text = ctx.read('WORKSHOP.md') || '';
  const before = findings.length;
  textChecks('WORKSHOP.md', text, findings);
  if (findings.length > before) stat.links = false;
}

// Для раздела «Оформление»: { checks, findings, kind } или null, если это не моды.
function analyze(ctx) {
  const d = detect(ctx);
  if (!d) return null;
  const findings = [];
  const stat = { info: true, lang: true, links: true, images: true };
  if (d.kind === 'Teardown') teardown(ctx, d.mods, findings, stat);
  else if (d.kind === 'ETS2/ATS') scs(ctx, d.mods, findings, stat);
  else mudrunner(ctx, findings, stat);
  const checks = [];
  const note = ['mods-kind', { kind: d.kind, count: d.mods.length }];
  if (d.kind === 'Teardown') checks.push(check('modsInfo', stat.info ? 'ok' : 'fail', ...note));
  if (d.kind !== 'MudRunner') checks.push(check('modsLang', stat.lang ? 'ok' : 'fail', ...(d.kind === 'Teardown' ? [] : note)));
  checks.push(check('modsLinks', stat.links ? 'ok' : 'fail', ...(d.kind === 'MudRunner' ? note : [])));
  if (d.kind !== 'MudRunner') checks.push(check('modsImages', stat.images ? 'ok' : 'fail'));
  return { kind: d.kind, mods: d.mods.map((m) => m.name), checks, findings };
}

module.exports = { analyze, detect, imageSize, parseInfo };
