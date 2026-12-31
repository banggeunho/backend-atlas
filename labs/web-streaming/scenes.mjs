// 감싼 자리마다 상품, 후기, 추천이 언제 도착하는지 재고, 추천이 실패하면 무엇이 남는지 Chrome으로 본다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/07-streaming');
const PARTS = `import { connection } from 'next/server';
const after = async (ms) => { await connection(); await new Promise((done) => { setTimeout(done, ms); }); };
export async function Product() { await after(100); return <h1>머그컵</h1>; }
export async function Reviews() { await after(500); return <p>후기 32개</p>; }
export async function Picks() { await after(2_000); return <p>추천 접시</p>; }
export async function Broken() { await after(300); throw new Error('추천 API가 멈춤'); }
export async function Quiet() { try { return await Broken(); } catch { return null; } }
`;
const HEAD = "import { Suspense } from 'react';\nimport { Broken, Picks, Product, Quiet, Reviews } from '../parts.js';\n";
const page = (body, more = '') => `${HEAD}${more}export default function Page() {\n  return (${body});\n}\n`;
const wait = '<Suspense fallback={<i>여는 중</i>}>';
const WAYS = {
  whole: ['페이지를 하나로 감쌈', page(`<main>${wait}<Product /><Reviews /><Picks /></Suspense></main>`)],
  picks: ['추천만 따로 감쌈', page(`<main>${wait}<Product /><Reviews />${wait}<Picks /></Suspense></Suspense></main>`)],
  each: ['셋을 저마다 감쌈', page(book.codeOf('저마다 감싼 페이지'))],
};
const guard = `${book.codeOf('추천만 막는 오류 경계')}\n`;
const screen = "'use client';\nexport default function Failed() { return <p>페이지를 열지 못했습니다</p>; }\n";
const base = (body, more) => page(`<main>${wait}<Product /></Suspense>${body}</main>`, more);
const FAILS = {
  bare: ['Suspense로만 감쌈, error.js가 받음', base(`${wait}<Broken /></Suspense>`)],
  guard: ['추천에 오류 경계를 둠', base(`<PicksGuard>${wait}<Broken /></Suspense></PicksGuard>`, "import PicksGuard from './guard.js';\n")],
  quiet: ['오류를 잡아 빈칸으로', base(`${wait}<Quiet /></Suspense>`)],
};
const FILES = {
  'app/parts.js': PARTS,
  ...Object.fromEntries(Object.entries({ ...WAYS, ...FAILS }).map(([path, [, code]]) => [`app/${path}/page.js`, code])),
  ...Object.fromEntries(Object.keys(FAILS).map((path) => [`app/${path}/error.js`, screen])),
  'app/guard/guard.js': guard,
};
const serve = async (name, work) => {
  const site = makeSite(name, FILES);
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
const WORDS = ['머그컵', '후기 32개', '추천 접시'];
const TEXT = 'JSON.stringify([performance.now(), document.body?.innerText ?? ""])';
// 데이터는 화면보다 먼저 응답에 실려 오기도 하므로, 응답의 글이 아니라 눈에 보이는 글로 잰다
const arrivals = (url) => withBrowser(async ({ open, run }) => {
  await open(url, 0);
  const seen = {};
  while (WORDS.some((word) => !seen[word])) {
    const [now, text] = JSON.parse(await run(TEXT, 10));
    WORDS.filter((word) => !seen[word] && text.includes(word)).forEach((word) => { seen[word] = now; });
  }
  return WORDS.map((word) => seen[word]);
});
const within = (ms) => `${Math.ceil(ms / 500) / 2}초 안`;
export const T1 = () => serve('streaming', async (url) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(WAYS)) {
    await (await fetch(`${url}/${path}`)).text();
    rows.push([label, ...(await arrivals(`${url}/${path}`)).map(within)]);
  }
  return rows;
});
const placeOf = (text) => (text.includes('추천을 불러오지') ? '안내가 보임' : text.includes('열지 못했습니다') ? '페이지 전체가 오류' : '빈칸');
export const T2 = () => serve('failing', async (url) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(FAILS)) {
    const { status } = await fetch(`${url}/${path}`);
    const text = await withBrowser(async ({ open, run }) => { await open(`${url}/${path}`, 2_000); return run('document.body.innerText'); });
    rows.push([label, text.includes('머그컵') ? '보임' : '사라짐', placeOf(text), String(status)]);
  }
  return rows;
});
