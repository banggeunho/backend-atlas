// 고장 여섯을 하나씩 심은 페이지를 재고, 원고의 firstLook이 어디를 가리키는지 본다.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { slowScripts, withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/14-diagnosis');
const HEAD = `import { Suspense } from 'react';
import { connection } from 'next/server';
import { cacheLife } from 'next/cache';
const ask = async (path) => (await fetch(process.env.API + path, { cache: 'no-store' })).json();
`;
const TOP = '<h1 id="it">머그컵</h1>';
const live = (body, more = '') => `${HEAD}${more}async function Live() { await connection(); ${body} }\nexport default function Page() { return <main>${TOP}<Suspense fallback="…"><Live /></Suspense></main>; }\n`;
const PRICE = '<b>{price}원</b>';
const FAULTS = {
  row: ['조회 넷이 줄을 섬', { 'page.js': live(`const { price } = await ask('/price'); await ask('/slow/200?a'); await ask('/slow/200?b'); await ask('/slow/200?c'); return ${PRICE};`) }],
  slow: ['추천 하나가 느림', { 'page.js': live(`const [{ price }] = await Promise.all([ask('/price'), ask('/slow/900')]); return ${PRICE};`) }],
  stale: ['버리지 않은 캐시', { 'page.js': `${HEAD}async function Price() { 'use cache'; cacheLife('max'); const { price } = await ask('/price'); return ${PRICE}; }\nexport default function Page() { return <main>${TOP}<Price /></main>; }\n` }],
  redraw: ['시간대를 정하지 않은 날짜', {
    'day.js': "'use client';\nexport function Day() { return <h1 id=\"it\">{new Date('2026-12-24T18:00:00Z').toLocaleDateString('ko-KR')}</h1>; }\n",
    'page.js': `${HEAD}import { Day } from './day.js';\nasync function Live() { await connection(); const { price } = await ask('/price'); return <><Day />${PRICE}</>; }\nexport default function Page() { return <Suspense fallback="…"><Live /></Suspense>; }\n`,
  }],
  heavy: ['필요 없는 큰 부품', {
    'part.js': `'use client';\nconst table = '${randomBytes(150_000).toString('hex')}';\nexport function Part({ word }) { return <p>{table.indexOf(word)}</p>; }\n`,
    'page.js': live(`const { price } = await ask('/price'); return <>${PRICE}<Part word="없음" /></>;`, "import { Part } from './part.js';\n"),
  }],
  busy: ['누를 때의 긴 계산', {
    'pick.js': "'use client';\nexport function Pick() { return <button onClick={() => { const until = performance.now() + 400; while (performance.now() < until); }}>고르기</button>; }\n",
    'page.js': live(`const { price } = await ask('/price'); return <>${PRICE}<Pick /></>;`, "import { Pick } from './pick.js';\n"),
  }],
};
const startApi = async () => {
  const state = { price: '12,000', calls: 0 };
  const server = createServer(async (request, response) => {
    state.calls += 1;
    await sleep(Number(request.url.match(/slow\/(\d+)/)?.[1] ?? 1));
    response.end(JSON.stringify({ price: state.price }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
};
const MARK = "(() => { const it = document.getElementById('it'); if (it) it.dataset.seen = 'yes'; })()";
const KEPT = "document.getElementById('it').dataset.seen === 'yes'";
const JS = "performance.getEntriesByType('resource').filter((one) => one.name.includes('.js')).reduce((sum, one) => sum + one.decodedBodySize, 0) / 1000";
const PRESS = "(() => { const from = performance.now(); document.querySelector('button')?.click(); return performance.now() - from; })()";
const signalsOf = async (url, front, api, name, base) => {
  await (await fetch(`${url}/${name}`)).text();
  api.state.calls = 0;
  const from = performance.now();
  const html = (await (await fetch(`${url}/${name}`)).text()).replaceAll('<!-- -->', '');
  const documentTime = performance.now() - from;
  const calls = api.state.calls;
  const seen = await withBrowser(async ({ open, run }) => {
    await open(`${front}/${name}`, 700);
    await run(MARK);
    await sleep(1_500);
    return { redrawn: !(await run(KEPT)), js: await run(JS), press: await run(PRESS) };
  });
  return { page: html.match(/<b>(\d\d,000)원/)?.[1], api: api.state.price, document: Math.round(documentTime / 100) * 100, calls, redrawn: seen.redrawn, js: Math.round((seen.js - base) / 100) * 100, press: Math.round(seen.press / 100) * 100 };
};
const SAY = [
  [(it) => it.page !== it.api, (it) => `API는 ${it.api}, 화면은 ${it.page}`],
  [(it) => it.redrawn, () => '붙은 뒤 화면을 새로 그림'],
  [(it) => it.document > 500, (it) => `문서 ${(it.document / 1000).toFixed(1)}초, 조회 ${it.calls}번`],
  [(it) => it.js > 200, (it) => `JS가 ${it.js}KB 더 많음`],
  [(it) => it.press > 200, (it) => `누르고 ${(it.press / 1000).toFixed(1)}초 멈춤`],
];
export const measure = async () => {
  const api = await startApi();
  const files = Object.fromEntries(Object.entries(FAULTS).flatMap(([name, [, group]]) => Object.entries(group).map(([file, code]) => [`app/${name}/${file}`, code])));
  const site = makeSite('diagnosis', { ...files, 'app/empty/page.js': `export default function Page() { return <main>${TOP}</main>; }\n` }, { env: { API: api.url } });
  try {
    await site.build();
    const running = await site.start({ TZ: 'UTC' });
    const front = await slowScripts(running.url, 900);
    try {
      api.state.price = '15,000';
      const base = await withBrowser(async ({ open, run }) => { await open(`${running.url}/empty`, 1_200); return run(JS); });
      const found = {};
      for (const name of Object.keys(FAULTS)) found[name] = await signalsOf(running.url, front.url, api, name, base);
      return found;
    } finally { front.close(); await running.stop(); await sleep(50); }
  } finally { site.clean(); api.close(); }
};
export const T1 = async () => {
  const { firstLook } = await book.evaluate('가장 먼저 볼 곳', {}, ['firstLook']);
  const found = await measure();
  return Object.entries(FAULTS).map(([name, [label]]) => [label, SAY.find(([is]) => is(found[name]))?.[1](found[name]) ?? '신호 없음', firstLook(found[name])]);
};
