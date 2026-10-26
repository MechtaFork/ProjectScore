'use strict';
// Общий балл: среднее баллов проверенных разделов с их весами.
// Раздел «не проверено» (score === null) в общий балл не входит и нулём не считается;
// зато видно, какая доля весов проверена (checkedWeight из 100).

const { SECTIONS } = require('./sections');

function validScore(s) {
  return typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= 100;
}

// extra - разделы вне семи (блок «Модели» с весом, только у проектов, где модели есть: ответ Алексея 26.10).
// Их вес добавляется и к проверенному, и к общему: доли семи разделов между собой не меняются.
function overall(sections, extra = []) {
  let sum = 0;
  let weight = 0;
  for (const s of sections.concat(extra)) {
    if (s.score === null || s.score === undefined) continue;
    if (!validScore(s.score)) throw new Error(`bad section score ${s.id}: ${s.score}`);
    sum += s.score * s.weight;
    weight += s.weight;
  }
  const total = SECTIONS.reduce((a, s) => a + s.weight, 0) + extra.reduce((a, s) => a + s.weight, 0);
  return {
    score: weight === 0 ? null : Math.round(sum / weight),
    checkedWeight: weight,
    totalWeight: total,
  };
}

// Сколько раздел даёт в общий балл, если бы были проверены все разделы.
// Никогда не больше своего веса.
function contribution(section) {
  if (section.score === null || section.score === undefined) return null;
  return (section.score * section.weight) / 100;
}

module.exports = { overall, contribution, validScore };
