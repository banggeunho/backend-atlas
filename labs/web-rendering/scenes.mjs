// 상품의 가격을 네 가지 방법으로 그려, 첫 HTML과 API 요청 수와 새 가격이 보이는 때를 견준다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startApi } from '../web-common/api.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/01-rendering');
const KEPT = book.codeOf('간직해 두는 가격');
const LIVE = book.codeOf('요청마다 읽는 가격');
const READ = 'const readPrice = async () => (await (await fetch(process.env.API)).json()).price;\n';
const page = (name) => `import { Suspense } from 'react';\nimport { Price } from './price.js';\nexport default function Page() {\n  return <main><h1>머그컵</h1>${name === 'live' ? '<Suspense fallback={<p>가격 확인 중</p>}><Price /></Suspense>' : '<Price />'}</main>;\n}\n`;
// 원고의 코드에서 읽는 함수만 가짜 API로 바꾼다
const withRead = (code, life) => code.replace(/import .*db.*\n/, READ).replaceAll('db.priceOf(id)', 'readPrice()').replace(/cacheLife\(.*\)/, `cacheLife(${life})`).replace('({ id })', '()');
const BROWSER = `'use client';
import { useEffect, useState } from 'react';
export function Price() {
  const [price, setPrice] = useState('');
  useEffect(() => { fetch(process.env.NEXT_PUBLIC_API).then((got) => got.json()).then((got) => setPrice(got.price)); }, []);
  return <p>{price}</p>;
}
`;
const WAYS = [
  ['아주 오래 간직(max)', { 'app/page.js': page('kept'), 'app/price.js': withRead(KEPT, "'max'") }],
  ['1초마다 새로', { 'app/page.js': page('kept'), 'app/price.js': withRead(KEPT, '{ stale: 30, revalidate: 1, expire: 3600 }') }],
  ['요청마다 읽음', { 'app/page.js': page('live'), 'app/price.js': withRead(LIVE, '') }],
  ['브라우저에서 채움', { 'app/page.js': page('browser'), 'app/price.js': BROWSER }],
];
const chunksOf = async (url) => {
  const parts = [];
  const decoder = new TextDecoder();
  for await (const part of (await fetch(url)).body) parts.push(decoder.decode(part, { stream: true }));
  return parts;
};
const placeOf = (parts, price) => {
  if (parts[0].includes(price)) return '처음부터';
  return parts.join('').includes(price) ? '같은 응답의 뒤에' : '없음';
};
// 1초마다 새로 만드는 쪽의 요청 수는 방문하는 간격에 따라 달라져 어림만 적는다
const timesOf = (asked) => (asked > 0 && asked < 10 ? '10번보다 적음' : `${asked}번`);
const won = (text) => `${Number(text).toLocaleString('en-US')}원`;
const scene = async ([name, files], index) => {
  let price = '12000';
  const api = await startApi(() => ({ price }), { delay: 50 });
  const site = makeSite(`rendering${index}`, files, { env: { API: api.url, NEXT_PUBLIC_API: api.url } });
  await site.build().catch((error) => { api.close(); throw error; });
  const running = await site.start();
  try {
    return await withBrowser(async ({ open, run }) => {
      const look = async () => { await open(running.url, 500); return (await run('document.body.innerText')).match(/\d{5}/)?.[0]; };
      const place = placeOf(await chunksOf(running.url), price);
      api.hits.length = 0;
      for (let visit = 0; visit < 10; visit += 1) await look();
      const asked = api.hits.length;
      price = '15000';
      const first = await look();
      await sleep(1_500);
      return [name, place, timesOf(asked), won(first), won(await look())];
    });
  } finally { await running.stop(); api.close(); site.clean(); }
};
export const T1 = async () => {
  const rows = [];
  for (const [index, way] of WAYS.entries()) rows.push(await scene(way, index));
  return rows;
};
