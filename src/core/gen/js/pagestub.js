'use strict';
// Пустое окно для скрипта страницы (задание 83): document, canvas, звук, таймеры - «пустышки»,
// которые принимают любой вызов и ничего не делают. Скрипт, который при загрузке вешает обработчики
// и ищет элементы, грузится, а его чистые функции можно проверить. Тот же текст вставляется в
// файл теста, поэтому тест грузит скрипт ровно так же, как пробник.

const STUB_SRC = [
  'function pageWindow(vm) {',
  '  const dummy = new Proxy(function () {}, {',
  '    get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : k === \'then\' ? undefined : dummy),',
  '    apply: () => dummy, construct: () => dummy, set: () => true, has: () => true,',
  '  });',
  '  const ctx = vm.createContext({});',
  '  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;',
  '  for (const k of [\'document\', \'navigator\', \'location\', \'history\', \'localStorage\', \'sessionStorage\', \'screen\', \'performance\',',
  '    \'addEventListener\', \'removeEventListener\', \'dispatchEvent\', \'requestAnimationFrame\', \'cancelAnimationFrame\', \'setTimeout\',',
  '    \'setInterval\', \'clearTimeout\', \'clearInterval\', \'matchMedia\', \'getComputedStyle\', \'fetch\', \'Image\', \'Audio\', \'AudioContext\',',
  '    \'webkitAudioContext\', \'OffscreenCanvas\', \'ResizeObserver\', \'MutationObserver\', \'IntersectionObserver\', \'Worker\', \'WebSocket\',',
  '    \'XMLHttpRequest\', \'alert\', \'confirm\', \'prompt\', \'devicePixelRatio\', \'innerWidth\', \'innerHeight\', \'THREE\', \'console\']) ctx[k] = dummy;',
  '  return ctx;',
  '}',
].join('\n');

// eslint-disable-next-line no-new-func
const pageWindow = new Function('vm', `${STUB_SRC}\nreturn pageWindow(vm);`);

module.exports = { STUB_SRC, pageWindow };
