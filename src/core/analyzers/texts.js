'use strict';
// Тексты и перевод интерфейса (этап 7, в разделе «Оформление»): опечатки по словарю,
// непереведённые строки (русские в английском блоке), склонения «5 файлов» без выбора формы,
// числа с точкой в русском интерфейсе, длинные тире в строках интерфейса. Только чтение.

const path = require('path');
const { finding, check } = require('../format');
const { register } = require('../messages');
const parse = require('../code/parse');
const common = require('../tests/common');

const LONG_DASH = '—'; // projectscore: ignore
// Частые опечатки: слово -> как правильно. Небольшой словарь самых частых ошибок.
const TYPOS = {
  вообщем: 'в общем', вобщем: 'в общем', сдесь: 'здесь', извените: 'извините', придти: 'прийти', будующ: 'будущ',
  расчитать: 'рассчитать', расчитыва: 'рассчитыва', незнаю: 'не знаю', немогу: 'не могу', ихний: 'их', ложить: 'класть',
  оффициальн: 'официальн', аггрегат: 'агрегат', проффесион: 'профессион', коментари: 'комментари', коментарий: 'комментарий',
  компютер: 'компьютер', програма: 'программа', подьезд: 'подъезд', учавств: 'участв', впринципе: 'в принципе',
  recieve: 'receive', seperate: 'separate', occured: 'occurred', untill: 'until', adress: 'address', lenght: 'length',
  widht: 'width', heigth: 'height', sucess: 'success', succesful: 'successful', existant: 'existent', dependancy: 'dependency',
  enviroment: 'environment', paramter: 'parameter', langauge: 'language', accross: 'across', begining: 'beginning',
  definately: 'definitely', neccessary: 'necessary', occurence: 'occurrence', thier: 'their', tommorow: 'tomorrow',
  truely: 'truly', wich: 'which', teh: 'the', reciept: 'receipt', acheive: 'achieve', calender: 'calendar', cancelation: 'cancellation',
};
const TYPO_RE = new RegExp(`(?<![\\p{L}])(${Object.keys(TYPOS).join('|')})\\p{L}*`, 'giu');
// Число перед существительным в родительном падеже множественного числа без выбора формы.
const PLURAL_RE = /(\$\{[^}]+\}|\{\w+\}|%d|\{\d\})\s+(файлов|проектов|тестов|строк|минут|секунд|часов|дней|ошибок|штук|игр|ходов|очков|баллов|мест|находок|модов|коммитов|раз|правок|запусков|кадров|точек|слов)(?![\p{L}])/u;
// Подстановка КОНСТАНТЫ ({MAX_OUTPUT_LINES}, ${MAX_LINES}) - число всегда одно, форму автор подобрал под него
// (ревью 30.10, В4): не находка. Ищем первое совпадение не с константой.
const CONST_SLOT = /^(?:\$\{\s*|\{)[A-Z][A-Z0-9_]*\s*\}$/;
function pluralHit(s) {
  const re = new RegExp(PLURAL_RE.source, 'gu');
  for (const m of s.matchAll(re)) if (!CONST_SLOT.test(m[1])) return m[0];
  return null;
}
// Дробное число с точкой и единица измерения в русской строке (1.5 МБ -> 1,5 МБ).
const RU_DOT_RE = /(?<![\d.v])\d+\.\d+\s?(%|МБ|ГБ|КБ|мс|сек|мин|м\b|км|с\b|раз|px|пикс)/;
const TO_FIXED_RE = /toFixed\(\d\)\}?\s*\$?\{?\s*['"`]?\s*(%|МБ|ГБ|КБ|мс|сек|мин)/; // projectscore: ignore
const UI_TEXT_FILE = /(^|\/)(i18n|l10n|locales?|lang|langs|strings|texts|messages|translations?)(\/|\.|_|-)|\.(xaml|resx)$/i;
const CYR = /[Ѐ-ӿ]/;

register({
  messages: {
    'texts.typo': {
      ru: { title: 'Опечатки в интерфейсе: {count}', why: 'Опечатку на экране видит каждый пользователь.', fix: 'Исправить: {list}.' },
      en: { title: 'Typos in the interface: {count}', why: 'Every user sees a typo on screen.', fix: 'Fix: {list}.' },
    },
    'texts.untranslated': {
      ru: { title: 'Непереведённые строки в английском интерфейсе: {count}', why: 'В английской версии вылезают русские слова.', fix: 'Перевести: {list}.' },
      en: { title: 'Untranslated strings in the English interface: {count}', why: 'Russian words show up in the English version.', fix: 'Translate: {list}.' },
    },
    'texts.plural': {
      ru: { title: 'Склонения после числа: {count}', why: 'Число перед словом в одной форме даёт «1 файлов», «2 ошибок».', fix: 'Выбирать форму по числу (1 файл, 2 файла, 5 файлов) или писать «файлов: N»: {list}.' },
      en: { title: 'Russian plural forms after a number: {count}', why: 'A number before a fixed word form gives "1 файлов", "2 ошибок".', fix: 'Pick the form by the number or write "файлов: N": {list}.' },
    },
    'texts.ruDot': {
      ru: { title: 'Дробные числа с точкой в русском интерфейсе: {count}', why: 'В русском тексте дробная часть отделяется запятой: 1,5 МБ.', fix: 'Форматировать числа для русского языка (toLocaleString(\'ru\')): {list}.' },
      en: { title: 'Decimal dot in the Russian interface: {count}', why: 'Russian text uses a decimal comma: 1,5 МБ.', fix: 'Format numbers for Russian (toLocaleString(\'ru\')): {list}.' },
    },
    'texts.dash': {
      ru: { title: 'Длинные тире в строках интерфейса: {count}', why: 'Наше правило: дефис вместо длинного тире - и в программах тоже.', fix: 'Заменить «—» на « - »: {list}.' }, // projectscore: ignore
      en: { title: 'Long dashes in interface strings: {count}', why: 'Our rule: a hyphen instead of a long dash, in programs too.', fix: 'Replace "—" with " - ": {list}.' }, // projectscore: ignore
    },
  },
  checks: {
    typos: { ru: 'Тексты: опечатки', en: 'Texts: typos' },
    translation: { ru: 'Тексты: перевод', en: 'Texts: translation' },
    plural: { ru: 'Тексты: склонения и числа', en: 'Texts: plurals and numbers' },
    uiDash: { ru: 'Тексты: длинные тире в интерфейсе', en: 'Texts: long dashes in the interface' },
  },
  notes: {
    'no-ui-texts': { ru: 'строк интерфейса не найдено', en: 'no interface strings found' },
    'no-en': { ru: 'английского интерфейса нет', en: 'no English interface' },
  },
});

// Строковые литералы файла: [{ s, line }]. Для XAML - значения текстовых атрибутов.
function strings(text, file) {
  const out = [];
  if (/\.(xaml|resx)$/i.test(file)) {
    const re = /(?:Text|Content|Header|ToolTip|Title|Watermark|Value)="([^"]*)"|<value>([^<]*)<\/value>/g;
    let m;
    while ((m = re.exec(text)) !== null) out.push({ s: m[1] || m[2] || '', line: text.slice(0, m.index).split('\n').length });
    return out;
  }
  const re = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const s = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
    out.push({ s, line: text.slice(0, m.index).split('\n').length, index: m.index });
  }
  return out;
}

// Файлы с текстами интерфейса: словари переводов, XAML, оконный код.
function uiFiles(ctx) {
  return ctx.own().filter((f) => {
    if (/(^|\/)(tests?|__tests__|fixtures|docs?|node_modules|vendor|dist|build)\//.test(f)) return false;
    if (UI_TEXT_FILE.test(f)) return true;
    const lang = parse.LANGS[path.posix.extname(f).toLowerCase()];
    if (!lang) return false;
    return common.classify(f, ctx.read(f)).ui;
  });
}

// Строки внутри блока «en: {...}» (или "en": {...}) - английская часть словаря.
function englishBlocks(text) {
  const ranges = [];
  const re = /(?:^|[\s,{])["']?en["']?\s*[:=]\s*\{/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let i = open;
    for (; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') { depth--; if (depth === 0) break; }
    }
    ranges.push([open, i]);
  }
  return ranges;
}

function list(items, max = 3) {
  return items.slice(0, max).join(', ') + (items.length > max ? ', ...' : '');
}

const IGNORE = 'projectscore: ignore';

// Для раздела «Оформление»: { checks, findings } или null, если строк интерфейса нет.
function analyze(ctx) {
  const files = uiFiles(ctx);
  if (files.length === 0) return null;
  const typos = [];
  const untranslated = [];
  const plural = [];
  const ruDot = [];
  const dashes = [];
  let anyEn = false;
  let any = false;
  for (const f of files) {
    const text = ctx.read(f);
    if (text === null || text.length > 2 * 1024 * 1024) continue;
    const lines = text.split(/\r?\n/);
    const en = englishBlocks(text);
    if (en.length) anyEn = true;
    for (const st of strings(text, f)) {
      if (!st.s || st.s.length < 2 || (lines[st.line - 1] || '').includes(IGNORE)) continue;
      any = true;
      const where = `${f}:${st.line}`;
      TYPO_RE.lastIndex = 0;
      const t = TYPO_RE.exec(st.s);
      if (t) typos.push(`${where} «${t[0]}» -> ${TYPOS[t[1].toLowerCase()]}`);
      if (st.index !== undefined && CYR.test(st.s) && en.some(([a, b]) => st.index > a && st.index < b)) untranslated.push(`${where} «${st.s.slice(0, 40)}»`);
      const ph = pluralHit(st.s);
      if (ph) plural.push(`${where} «${ph}»`);
      if (CYR.test(st.s) && RU_DOT_RE.test(st.s)) ruDot.push(`${where} «${st.s.match(RU_DOT_RE)[0]}»`);
      if (st.s.includes(LONG_DASH)) dashes.push(where);
    }
    lines.forEach((l, i) => { if (TO_FIXED_RE.test(l) && CYR.test(l) && !l.includes(IGNORE)) ruDot.push(`${f}:${i + 1} toFixed`); });
  }
  if (!any) return null;
  const findings = [];
  const add = (arr, level, rule) => { if (arr.length) findings.push(finding(level, rule, { file: arr[0].split(':')[0], line: Number(arr[0].split(':')[1].split(' ')[0]) || null, params: { count: arr.length, list: list(arr) } })); };
  add(typos, 'B', 'texts.typo');
  add(untranslated, 'B', 'texts.untranslated');
  add(plural, 'V', 'texts.plural');
  add(ruDot, 'V', 'texts.ruDot');
  add(dashes, 'V', 'texts.dash');
  const checks = [
    check('typos', typos.length ? 'fail' : 'ok'),
    anyEn ? check('translation', untranslated.length ? 'fail' : 'ok') : check('translation', 'na', 'no-en'),
    check('plural', plural.length || ruDot.length ? 'fail' : 'ok'),
    check('uiDash', dashes.length ? 'fail' : 'ok'),
  ];
  return { checks, findings };
}

module.exports = { analyze, strings, englishBlocks, uiFiles, TYPOS, PLURAL_RE, RU_DOT_RE, pluralHit };
