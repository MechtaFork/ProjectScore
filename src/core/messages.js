'use strict';
// Тексты находок на двух языках. Ключ - правило, в тексте {имя} заменяется параметром.
// title - что не так, why - почему плохо, fix - как исправить.

const MESSAGES = {
  'docs.readme.missing': {
    ru: { title: 'Нет README', why: 'Без README непонятно, что это за проект и как его запустить.', fix: 'Добавить README.md (английский) и README.ru.md (русский).' },
    en: { title: 'No README', why: 'Without a README nobody knows what the project is or how to run it.', fix: 'Add README.md (English) and README.ru.md (Russian).' },
  },
  'docs.readme.lang': {
    ru: { title: 'README только на одном языке: нет {missing}', why: 'Правило: README на английском и на русском.', fix: 'Добавить {file}.' },
    en: { title: 'README in one language only: {missing} is missing', why: 'Rule: README in English and in Russian.', fix: 'Add {file}.' },
  },
  'docs.badges.missing': {
    ru: { title: 'В шапке нет строки значков', why: 'Шапка README по стандарту: строка значков, пустая строка, абзац авторства.', fix: 'Добавить одну строку значков: Status, Release, CI, License, стек, Website, Built with Claude Code.' },
    en: { title: 'No badge line in the header', why: 'Standard README header: a badge line, an empty line, the authorship paragraph.', fix: 'Add one badge line: Status, Release, CI, License, stack, Website, Built with Claude Code.' },
  },
  'docs.badges.split': {
    ru: { title: 'Значки не одной строкой (строк: {count})', why: 'Значки, разбросанные по строкам, превращаются в несколько абзацев и ломают шапку.', fix: 'Собрать все значки в одну строку.' },
    en: { title: 'Badges are not on one line ({count} lines)', why: 'Badges spread over lines become several paragraphs and break the header.', fix: 'Put all badges on one line.' },
  },
  'docs.badges.builtWith': {
    ru: { title: 'Нет значка «Built with Claude Code»', why: 'Значок стоит во всех README проектов.', fix: 'Добавить значок Built with Claude Code последним в строке значков.' },
    en: { title: 'No "Built with Claude Code" badge', why: 'Every project README carries this badge.', fix: 'Add the Built with Claude Code badge last in the badge line.' },
  },
  'docs.badges.builtWithLast': {
    ru: { title: 'Значок «Built with Claude Code» не последний', why: 'Порядок значков: Status, Release, CI, License, стек, Website, Built with Claude Code.', fix: 'Перенести значок в конец строки.' },
    en: { title: 'The "Built with Claude Code" badge is not last', why: 'Badge order: Status, Release, CI, License, stack, Website, Built with Claude Code.', fix: 'Move the badge to the end of the line.' },
  },
  'docs.badges.status': {
    ru: { title: 'Нет значка статуса', why: 'Статус честно говорит, выпущен проект или ещё в работе.', fix: 'Добавить значок Status первым: stable, in development или planned.' },
    en: { title: 'No status badge', why: 'The status badge tells honestly whether the project is released.', fix: 'Add a Status badge first: stable, in development or planned.' },
  },
  'docs.header.blank': {
    ru: { title: 'После строки значков нет пустой строки', why: 'Без пустой строки Markdown склеивает значки со следующим текстом в один абзац.', fix: 'Вставить пустую строку сразу после строки значков.' },
    en: { title: 'No empty line after the badge line', why: 'Without an empty line Markdown glues the badges and the next text into one paragraph.', fix: 'Insert an empty line right after the badge line.' },
  },
  'docs.author.missing': {
    ru: { title: 'Нет строки авторства', why: 'В каждом README сказано, что код написал Claude, а идеи и решения - Алексея.', fix: 'Добавить абзац: «Код, тесты и документация этого проекта написаны Claude (Anthropic) в Claude Code. Идеи, проверка и решения - Алексей.»' },
    en: { title: 'No authorship line', why: 'Every README says the code is written by Claude and the ideas and decisions are Alexey\'s.', fix: 'Add the paragraph: "Code, tests and docs are written by Claude (Anthropic) in Claude Code. Ideas, testing and decisions - Alexey."' },
  },
  'docs.author.sameParagraph': {
    ru: { title: 'Строка авторства в одном абзаце со значками', why: 'Стандарт шапки: авторство - отдельный абзац после пустой строки.', fix: 'Отделить строку авторства пустой строкой.' },
    en: { title: 'Authorship is in the same paragraph as the badges', why: 'Header standard: authorship is its own paragraph after an empty line.', fix: 'Separate the authorship line with an empty line.' },
  },
  'docs.author.lang': {
    ru: { title: 'Строка авторства не на языке файла', why: 'В русском README строка авторства русская, в английском - английская.', fix: 'Заменить строку на вариант для языка файла.' },
    en: { title: 'Authorship line is in the wrong language', why: 'The Russian README has the Russian line, the English one the English line.', fix: 'Use the line for the language of the file.' },
  },
  'docs.license.missing': {
    ru: { title: 'Нет файла лицензии', why: 'Без лицензии код на GitHub формально нельзя использовать.', fix: 'Добавить LICENSE (у проектов Алексея - MIT).' },
    en: { title: 'No license file', why: 'Without a license the code on GitHub cannot formally be used.', fix: 'Add LICENSE (Alexey\'s projects use MIT).' },
  },
  'docs.changelog.missing': {
    ru: { title: 'Нет CHANGELOG', why: 'У проекта есть версии, а что в них поменялось, нигде не записано.', fix: 'Добавить CHANGELOG.md с разделом на каждую версию.' },
    en: { title: 'No CHANGELOG', why: 'The project has versions, but what changed in them is written nowhere.', fix: 'Add CHANGELOG.md with a section for every version.' },
  },
  'docs.changelog.version': {
    ru: { title: 'В CHANGELOG нет версии {version}', why: 'CHANGELOG пишется на каждую версию.', fix: 'Добавить раздел «{version}» с тем, что изменилось для пользователя.' },
    en: { title: 'CHANGELOG has no section for {version}', why: 'CHANGELOG has a section for every version.', fix: 'Add a "{version}" section with what changed for the user.' },
  },
  'rules.dash': {
    ru: { title: 'Длинные тире: {count}', why: 'Наше правило: дефис вместо длинного тире.', fix: 'Заменить «—» на « - » (строки: {lines}).' }, // projectscore: ignore
    en: { title: 'Long dashes: {count}', why: 'Our rule: a hyphen instead of a long dash.', fix: 'Replace "—" with " - " (lines: {lines}).' }, // projectscore: ignore
  },
  'rules.donate': {
    ru: { title: 'Упоминание Ko-fi', why: 'Ko-fi отменён 18.10: нигде не упоминать.', fix: 'Убрать значок, ссылку или строку.' }, // projectscore: ignore
    en: { title: 'Ko-fi is mentioned', why: 'Ko-fi was dropped on 18.10: do not mention it anywhere.', fix: 'Remove the badge, link or line.' }, // projectscore: ignore
  },
  'rules.funding': {
    ru: { title: 'Есть .github/FUNDING.yml', why: 'Кнопка Sponsor и донаты отменены вместе с Ko-fi.', fix: 'Удалить FUNDING.yml.' }, // projectscore: ignore
    en: { title: '.github/FUNDING.yml exists', why: 'The Sponsor button and donations were dropped with Ko-fi.', fix: 'Delete FUNDING.yml.' }, // projectscore: ignore
  },
  'rules.version.mismatch': {
    ru: { title: 'Версия в установщике {got}, в программе {want}', why: 'Установщик соберётся с чужим номером, «Установка и удаление» покажет не ту версию.', fix: 'Поднять версию в обоих местах ({other}).' },
    en: { title: 'Installer version {got}, program version {want}', why: 'The installer is built with a wrong number and Windows shows the wrong version.', fix: 'Set the version in both places ({other}).' },
  },
  'rules.version.pair': {
    ru: { title: 'Версия расходится: {got} и {want}', why: 'Одна и та же программа называет себя разными номерами.', fix: 'Сделать версию одинаковой ({other}).' },
    en: { title: 'Versions differ: {got} and {want}', why: 'The same program reports two different numbers.', fix: 'Make the versions equal ({other}).' },
  },
  'rules.version.lock': {
    ru: { title: 'package-lock.json отстал: {got} вместо {want}', why: 'Версия поднята в package.json, а lock-файл не обновлён.', fix: 'Выполнить npm install, чтобы lock-файл взял версию {want}.' },
    en: { title: 'package-lock.json is behind: {got} instead of {want}', why: 'The version was raised in package.json but the lock file was not updated.', fix: 'Run npm install so the lock file takes version {want}.' },
  },
  'rules.installall': {
    ru: { title: 'Нет строки в InstallAll ({repo})', why: 'Каждая выпущенная программа с установщиком ставится через InstallAll.', fix: 'Добавить строку в $Apps в install-all.ps1 и в tests/update-releases.ps1.' },
    en: { title: 'No InstallAll line ({repo})', why: 'Every released program with an installer is installed through InstallAll.', fix: 'Add a line to $Apps in install-all.ps1 and to tests/update-releases.ps1.' },
  },
};

// Названия проверок раздела (для списка «что проверено»).
const CHECKS = {
  readme: { ru: 'README на двух языках', en: 'README in two languages' },
  header: { ru: 'Шапка README', en: 'README header' },
  license: { ru: 'Лицензия', en: 'License' },
  changelog: { ru: 'CHANGELOG на каждую версию', en: 'CHANGELOG for every version' },
  dash: { ru: 'Длинные тире', en: 'Long dashes' },
  donate: { ru: 'Ko-fi нигде', en: 'No Ko-fi' }, // projectscore: ignore
  version: { ru: 'Версия в двух местах', en: 'Version in two places' },
  installall: { ru: 'Строка в InstallAll', en: 'InstallAll line' },
};

// Пояснения, почему проверка не сделана или не нужна.
const NOTES = {
  'no-readme': { ru: 'нет README', en: 'no README' },
  'no-versions': { ru: 'у проекта нет версий', en: 'the project has no versions' },
  'no-pair': { ru: 'версия записана в одном месте или нигде', en: 'the version is in one place or nowhere' },
  'no-installer': { ru: 'нет установщика', en: 'no installer' },
  'not-released': { ru: 'не выпущено: тегов нет', en: 'not released: no tags' },
  'no-installall': { ru: 'файл InstallAll не найден', en: 'InstallAll file not found' },
  'no-repo-name': { ru: 'не найдено имя репозитория на GitHub', en: 'GitHub repository name not found' },
  'stage': { ru: 'будет на этапе {stage}', en: 'comes in stage {stage}' },
  'no-git': { ru: 'не git-репозиторий', en: 'not a git repository' },
  'not-published': { ru: 'проект не выкладывается на GitHub', en: 'the project is not published to GitHub' },
  'no-network': { ru: 'нет сети или инструмент не ответил', en: 'no network or the tool did not answer' },
};

// Параметр бывает строкой или парой { ru, en } - тогда берётся язык текста.
function fill(text, params, lang) {
  return String(text).replace(/\{(\w+)\}/g, (m, k) => {
    if (!params || params[k] === undefined || params[k] === null) return m;
    const v = params[k];
    if (typeof v === 'object' && v.ru !== undefined) return String(v[lang] !== undefined ? v[lang] : v.ru);
    // Дробное число в русском тексте - с запятой: 87,3 %.
    if (typeof v === 'number' && lang === 'ru') return String(v).replace('.', ',');
    return String(v);
  });
}

function render(rule, params) {
  const m = MESSAGES[rule];
  if (!m) throw new Error(`no message for rule ${rule}`);
  const out = {};
  for (const lang of ['ru', 'en']) {
    out[lang] = {};
    // Список, кончающийся «, ...», и точка совета не дают «....» (ревью 30.10, В5).
    for (const k of ['title', 'why', 'fix']) out[lang][k] = fill(m[lang][k], params, lang).replace(/\.\.\.\./g, '...');
  }
  return out;
}

function note(id, params) {
  const n = NOTES[id];
  if (!n) throw new Error(`no note ${id}`);
  return { ru: fill(n.ru, params, 'ru'), en: fill(n.en, params, 'en') };
}

// Анализаторы добавляют свои тексты: { messages, checks, notes }. Повтор ключа - ошибка,
// чтобы два раздела случайно не затёрли тексты друг друга.
function register(tables) {
  for (const [name, target] of [['messages', MESSAGES], ['checks', CHECKS], ['notes', NOTES]]) {
    for (const [k, v] of Object.entries(tables[name] || {})) {
      if (target[k] && target[k] !== v) throw new Error(`duplicate ${name} key: ${k}`);
      target[k] = v;
    }
  }
}

module.exports = { MESSAGES, CHECKS, NOTES, render, note, fill, register };
