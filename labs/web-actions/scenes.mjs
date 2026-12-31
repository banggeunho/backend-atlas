// 주문 단추를 두 번 누르거나, 답을 잃고 다시 눌렀을 때 주문이 몇 개 생기는지 센다.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/11-actions');
const STORE = `const all = (globalThis.orders ??= []);
export const db = { order: {
  findByKey: async (key) => all.find((one) => one.key === key),
  create: async (one) => { all.push(one); return one; },
} };
export const countOf = (who) => all.filter((one) => one.who === who).length;
`;
const plain = (who) => `'use server';
import { db } from '../store.js';
export async function placeOrder() { await new Promise((done) => { setTimeout(done, 300); }); return db.order.create({ who: '${who}' }); }
`;
const keyed = (who) => `'use server';
import { db as real } from '../store.js';
const db = { order: { ...real.order, create: async (one) => { await new Promise((done) => { setTimeout(done, 300); }); return real.order.create({ ...one, who: '${who}' }); } } };
${book.codeOf('같은 키면 같은 주문')}
`;
const button = (body) => `'use client';\nimport { useRef, useState, useTransition } from 'react';\nimport { placeOrder } from './actions.js';\n${body}\nexport default function Page() { return <main><OrderButton /></main>; }\n`;
const bare = 'function OrderButton() { return <button onClick={() => { placeOrder().catch(() => {}); }}>주문</button>; }';
const pageOf = { bare: button(bare), pending: button(book.codeOf('누르면 쉬는 단추')), key: button(book.codeOf('키를 들고 있는 단추')) };
const heart = (body) => `'use client';\nimport { startTransition, useOptimistic, useState, useTransition } from 'react';\nimport { saveHeart } from './actions.js';\n${body}\nexport default function Page() { return <main><Heart /></main>; }\n`;
const waitHeart = "function Heart() { const [on, setOn] = useState(false); return <button onClick={async () => setOn(await saveHeart(!on))}>{on ? '찜함' : '찜'}</button>; }";
const heartActions = (fail) => `'use server';\nexport async function saveHeart(on) { await new Promise((done) => { setTimeout(done, 700); }); ${fail ? "throw new Error('저장 실패');" : 'return on;'} }\n`;
const FILES = {
  'app/store.js': STORE,
  'app/count/route.js': "import { countOf } from '../store.js';\nexport async function GET(request) { return Response.json(countOf(new URL(request.url).searchParams.get('who'))); }\n",
  ...Object.fromEntries(['twice', 'lost'].flatMap((when) => Object.entries(pageOf).flatMap(([name, code]) => [
    [`app/${name}-${when}/page.js`, code], [`app/${name}-${when}/actions.js`, (name === 'key' ? keyed : plain)(`${name}-${when}`)],
  ]))),
  'app/wait/page.js': heart(waitHeart), 'app/wait/actions.js': heartActions(false),
  'app/good/page.js': heart(book.codeOf('먼저 바꾸는 하트')), 'app/good/actions.js': heartActions(false),
  'app/bad/page.js': heart(book.codeOf('먼저 바꾸는 하트')), 'app/bad/actions.js': heartActions(true),
};
// 첫 주문은 서버까지 가지만 답을 브라우저에 돌려주지 않는다
const loseFirst = async (target) => {
  let posts = 0;
  const relay = async (request, response) => {
    const body = Buffer.concat(await request.toArray());
    const { host, connection, ...headers } = request.headers;
    const answer = await fetch(target + request.url, { method: request.method, headers: { ...headers, 'x-forwarded-host': host }, body: body.length ? body : undefined });
    const text = Buffer.from(await answer.arrayBuffer());
    if (request.method === 'POST' && (posts += 1) === 1) { response.destroy(); return; }
    const kept = Object.fromEntries([...answer.headers].filter(([name]) => !['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(name)));
    response.writeHead(answer.status, kept);
    response.end(text);
  };
  const server = createServer((request, response) => { relay(request, response).catch(() => response.destroy()); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
};
const serve = async (work) => {
  const site = makeSite('actions', FILES);
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
const PRESS = "document.querySelector('button').click()";
const count = async (url, who) => `${await (await fetch(`${url}/count?who=${who}`)).json()}개`;
const twice = async (url, name) => {
  await withBrowser(async ({ open, run }) => { await open(`${url}/${name}-twice`, 900); await run(PRESS, 100); await run(PRESS, 1_500); });
  return count(url, `${name}-twice`);
};
const lost = async (url, name) => {
  const front = await loseFirst(url);
  try {
    await withBrowser(async ({ open, run }) => { await open(`${front.url}/${name}-lost`, 900); await run(PRESS, 1_200); await run(PRESS, 1_200); });
    return await count(url, `${name}-lost`);
  } finally { front.close(); }
};
const GUARDS = { bare: '아무것도 안 함', pending: '누르면 단추를 쉬게 함', key: '서버가 같은 키를 알아봄' };
export const T1 = () => serve(async (url) => {
  const rows = [];
  for (const [name, label] of Object.entries(GUARDS)) rows.push([label, await twice(url, name), await lost(url, name)]);
  return rows;
});
const HEARTS = { wait: '답을 기다렸다 바꿈, 성공', good: '먼저 바꿈, 성공', bad: '먼저 바꿈, 실패' };
export const T2 = () => serve(async (url) => {
  const rows = [];
  for (const [path, label] of Object.entries(HEARTS)) {
    rows.push(await withBrowser(async ({ open, run }) => {
      await open(`${url}/${path}`, 900);
      await run(PRESS, 200);
      const now = await run("document.querySelector('button').innerText");
      await sleep(1_300);
      return [label, now, await run("document.querySelector('button').innerText")];
    }));
  }
  return rows;
});
// 켠 바로 뒤에 한 번 더 눌러 끈다
export const undone = () => serve((url) => withBrowser(async ({ open, run }) => {
  await open(`${url}/good`, 900);
  await run(PRESS, 200);
  await run(PRESS, 2_000);
  return run("document.querySelector('button').innerText");
}));
