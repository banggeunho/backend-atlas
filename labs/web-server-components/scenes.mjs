// 'use client'를 적은 자리마다 브라우저가 받는 JS의 양을 재고, 경계를 넘길 수 있는 값을 본다. 부품의 크기는 정한 값이다.
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/03-server-components');
const KB = 1_000;
const blob = (size) => randomBytes(size / 2).toString('hex');
const LIBS = {
  'lib/calendar.js': `const table = '${blob(60 * KB)}';\nexport const Calendar = ({ day = 'x' }) => <p data-at={table.indexOf(day)}>달력</p>;\n`,
  'lib/markdown.js': `const rules = '${blob(80 * KB)}';\nexport const Markdown = ({ text }) => <p data-at={rules.indexOf(text)}>{text}</p>;\n`,
};
const USE = "'use client';\n";
const picker = `${USE}import { useState } from 'react';\nimport { Calendar } from '../../lib/calendar.js';\n${book.codeOf('날짜 고르기')}\n`;
const lazyPicker = `${USE}import { useState } from 'react';\nimport dynamic from 'next/dynamic';\n${book.codeOf('누른 뒤에 받는 달력')}\n${book.codeOf('날짜 고르기')}\n`;
const page = (top, extra = '') => `${top}import { Markdown } from '../../lib/markdown.js';\nimport { DatePicker } from './picker.js';\n${extra}export default function Page() { return <main><h1>머그컵</h1><Markdown text="설명" /><DatePicker /></main>; }\n`;
const tabs = `${USE}import { useState } from 'react';\n${book.codeOf('접는 상자')}\n`;
const FILES = {
  ...LIBS,
  'app/empty/page.js': 'export default function Page() { return <main>빈 쪽</main>; }\n',
  'app/none/page.js': "import { Markdown } from '../../lib/markdown.js';\nexport default function Page() { return <main><h1>머그컵</h1><Markdown text=\"설명\" /></main>; }\n",
  'app/top/page.js': page(USE), 'app/top/picker.js': picker,
  'app/leaf/page.js': page(''), 'app/leaf/picker.js': picker,
  'app/lazy/page.js': page(''), 'app/lazy/picker.js': lazyPicker,
  'app/inside/page.js': "import { Fold } from './fold.js';\nimport { Markdown } from '../../lib/markdown.js';\nimport { DatePicker } from './picker.js';\nexport default function Page() { return <main><Fold><Markdown text=\"설명\" /></Fold><DatePicker /></main>; }\n",
  'app/inside/fold.js': tabs, 'app/inside/picker.js': lazyPicker,
};
const LOADED = "performance.getEntriesByType('resource').filter((one) => one.name.includes('.js')).reduce((sum, one) => sum + one.decodedBodySize, 0)";
const CLICK = "[...document.querySelectorAll('button')].find((one) => one.innerText.includes('날짜'))?.click()";
const jsOf = (url, path) => withBrowser(async ({ open, run }) => {
  await open(`${url}/${path}`, 1_500);
  const first = Number(await run(LOADED));
  await run(CLICK, 1_000);
  return [first, Number(await run(LOADED)), await run("document.body.innerText.includes('달력')")];
});
const round = (bytes) => `${Math.round(bytes / KB / 10) * 10}KB`;
const PLACES = { none: '달력이 없던 때', top: '페이지 맨 위에', leaf: '날짜 고르기에만', lazy: '날짜 고르기에만, 달력은 누른 뒤', inside: '설명을 접는 상자로 감쌈' };
const serve = async (name, files, work) => {
  const site = makeSite(name, files);
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
export const T1 = () => serve('server-components', FILES, async (url) => {
  const [base] = await jsOf(url, 'empty');
  const rows = [];
  for (const [path, label] of Object.entries(PLACES)) {
    const [first, clicked] = await jsOf(url, path);
    rows.push([label, round(first - base), round(clicked - first)]);
  }
  return rows;
});

const VALUES = {
  글과숫자: '{ name: "머그컵", price: 12000, colors: ["red"] }', 날짜: 'new Date(0)', 맵: 'new Map([["red", new Set([3])]])', 약속: 'Promise.resolve(3)', 그린것: '<b>설명</b>', 액션: 'save', 함수: '() => 1', 클래스: 'new Money(12000)',
};
const NAMES = { 글과숫자: '글, 숫자, 객체, 배열', 날짜: 'Date', 맵: 'Map, Set', 약속: 'Promise', 그린것: '이미 그린 요소(children)', 액션: '서버 액션', 함수: '보통 함수', 클래스: '클래스로 만든 객체' };
const keys = Object.keys(VALUES);
const crossing = {
  'app/box.js': `${USE}export function Box({ value }) { return <i>{typeof value}</i>; }\n`,
  'app/actions.js': "'use server';\nexport async function save() {}\n",
  ...Object.fromEntries(keys.map((key, i) => [`app/v${i}/page.js`, `import { connection } from 'next/server';\nimport { Suspense } from 'react';\nimport { Box } from '../box.js';\nimport { save } from '../actions.js';\nclass Money { constructor(won) { this.won = won; } }\nasync function Live() { await connection(); return <Box value={${VALUES[key]}} />; }\nexport default function Page() { return <Suspense fallback={null}><Live /></Suspense>; }\n`])),
};
export const T2 = () => serve('crossing', crossing, async (url) => {
  const rows = [];
  for (const [i, key] of keys.entries()) {
    const html = await (await fetch(`${url}/v${i}`)).text();
    rows.push([NAMES[key], /<i>\w+<\/i>/.test(html) ? '넘어감' : '오류']);
  }
  return rows;
});
