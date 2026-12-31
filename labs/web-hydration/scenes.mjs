// 서버와 브라우저가 다르게 그린 값이 붙은 뒤 어떻게 되는지 진짜 Chrome으로 본다. 서버의 시간대는 UTC로 둔다.
import { setTimeout as sleep } from 'node:timers/promises';
import { slowScripts, withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('web/02-hydration');
const LATE = 2_000;
const client = (body, bring = '') => `'use client';\n${bring}\n${body}\n`;
const NIGHT = "new Date('2026-12-24T18:00:00Z')";
const BROKEN = {
  now: client("export function It() { return <b id=\"it\">{String(performance.timeOrigin + performance.now())}</b>; }"),
  random: client('export function It() { return <b id="it">{String(Math.random())}</b>; }'),
  zone: client(`export function It() { return <b id="it">{${NIGHT}.toLocaleDateString('ko-KR')}</b>; }`),
  stored: client(book.codeOf('어긋나는 최근 본 상품'), "import { useState } from 'react';"),
  attribute: client("export function It() { return <b id=\"it\" className={typeof window === 'undefined' ? 'light' : 'dark'}>화면</b>; }"),
  nested: client('export function It() { return <p><b id="it">가격</b><div>12,000원</div></p>; }'),
};
const FIXED = {
  given: client(`export function It() { return <b id="it">{${NIGHT}.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}</b>; }`),
  later: client(book.codeOf('붙은 뒤에 읽기'), "import { useSyncExternalStore } from 'react';"),
  script: "export function It() { return <><b id=\"it\" className=\"light\" suppressHydrationWarning>화면</b><script dangerouslySetInnerHTML={{ __html: `" + book.codeOf('그리기 전에 고치는 스크립트').replaceAll('document.documentElement', "document.getElementById('it')") + "` }} /></>; }\n",
  allowed: client(`export function It() { return <b id="it" suppressHydrationWarning>{${NIGHT}.toLocaleDateString('ko-KR')}</b>; }`),
};
const page = `import { Suspense } from 'react';
import { connection } from 'next/server';
import { It } from './it.js';
async function Live() { await connection(); return <><It /><i id="near">옆 글</i></>; }
export default function Page() { return <main><Suspense fallback={null}><Live /></Suspense></main>; }
`;
const filesOf = (group) => Object.fromEntries(Object.entries(group).flatMap(([name, code]) => [[`app/${name}/it.js`, code], [`app/${name}/page.js`, page]]));
const LOOK = "(() => { const it = document.getElementById('it'); return JSON.stringify([it.innerText, it.className, it.dataset.seen ?? '', document.getElementById('near').dataset.seen ?? '']); })()";
const MARK = "['it', 'near'].forEach((id) => { document.getElementById(id).dataset.seen = 'yes'; })";

const seeOne = (url, name) => withBrowser(async ({ open, run }) => {
  await open(`${url}/seed`, 300);
  await run("localStorage.setItem('recent', '3'); localStorage.setItem('theme', 'dark')");
  await open(`${url}/${name}`, 900);
  const [before, was] = JSON.parse(await run(LOOK));
  await run(MARK);
  await sleep(LATE + 1_500);
  const [after, now, seen, near] = JSON.parse(await run(LOOK));
  return { before, after, was, now, kept: seen === 'yes', near: near === 'yes' };
});
export const seeAll = async (group) => {
  const site = makeSite('hydration', { ...filesOf(group), 'app/seed/page.js': 'export default function Seed() { return <p>빈 쪽</p>; }\n' });
  await site.build();
  const running = await site.start({ TZ: 'UTC' });
  const front = await slowScripts(running.url, LATE);
  try {
    const found = {};
    for (const name of Object.keys(group)) found[name] = await seeOne(front.url, name);
    return found;
  } finally { front.close(); await running.stop(); await sleep(50); site.clean(); }
};
const won = (kept) => (kept ? '그대로 씀' : '새로 그림');
const rowsOf = (names, found, show) => Object.entries(names).map(([name, label]) => [label, ...show(found[name])]);
export const T1 = async () => rowsOf({ now: '지금 시각', random: '난수', zone: '시간대를 정하지 않은 날짜', stored: '브라우저에 저장한 값', nested: 'p 안에 넣은 div', attribute: '속성(className)만 다름' }, await seeAll(BROKEN), (one) => {
  const changed = one.before !== one.after;
  return [changed ? '글자가 바뀜' : one.now === 'light' ? '서버의 light가 남음' : '글자는 같음', won(one.kept), won(one.near)];
});
export const T2 = async () => rowsOf({ given: '시간대를 정해서 그림', later: '붙은 뒤에 읽음', script: '보이기 전에 스크립트로 고침', allowed: '달라도 된다고 적음' }, await seeAll(FIXED), (one) => {
  const [first, last] = one.was ? [one.was, one.now] : [one.before, one.after];
  return [first, last, won(one.kept)];
});
