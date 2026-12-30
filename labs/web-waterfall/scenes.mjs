// API 하나하나는 0.3초인데 페이지가 얼마나 걸리는지, 같은 것을 몇 번 묻는지 잰다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startApi } from '../web-common/api.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/06-waterfall');
const DELAY = 300;
const ASK = "const ask = async (path) => (await fetch(process.env.API + path, { cache: 'no-store' })).json();\n";
const HEAD = `import { cache, Suspense } from 'react';\nimport { connection } from 'next/server';\n${ASK}`;
const whole = (code, body = '<Product id="7" />') => `${HEAD}${code}\nasync function Live() { await connection(); return ${body}; }\nexport default function Page() { return <Suspense fallback={<p>여는 중</p>}><Live /></Suspense>; }\n`;
const NESTED = `async function Delivery({ seller }) { const it = await ask('/delivery/' + seller); return <p>{it.name}</p>; }
async function Reviews({ id, seller }) { const it = await ask('/reviews/' + id); return <><p>{it.name}</p><Delivery seller={seller} /></>; }
async function Stock({ id, seller }) { const it = await ask('/stock/' + id); return <><p>{it.name}</p><Reviews id={id} seller={seller} /></>; }
async function Product({ id }) { const it = await ask('/product/' + id); return <><p>{it.name}</p><Stock id={id} seller={it.seller} /></>; }`;
const WAYS = {
  row: ['하나씩 기다림', whole(book.codeOf('하나씩 기다리는 페이지'))],
  nested: ['컴포넌트마다 읽음, 겹쳐 놓음', whole(NESTED)],
  all: ['함께 시작함', whole(book.codeOf('함께 시작하는 페이지'))],
  one: ['한 번에 묶어 주는 API', whole("async function Product({ id }) { const it = await ask('/page/' + id); return <p>{it.name}</p>; }")],
};
const TITLE = 'async function Title() { const it = await load(7); return <h1>{it.name}</h1>; }\nasync function Seller() { const it = await load(7); return <p>{it.seller}</p>; }\nasync function Crumb() { const it = await load(7); return <i>{it.name}</i>; }\n';
const THREE = '<><Title /><Seller /><Crumb /></>';
// DB를 읽는 함수처럼 fetch의 겹침 정리가 듣지 않게 POST로 묻는다
const db = "const query = async (path) => (await fetch(process.env.API + path, { method: 'POST' })).json();\n";
const authors = "const ids = Array.from({ length: 20 }, (_, i) => i);\n";
const SAME = {
  fetch: ['세 컴포넌트가 같은 주소를 fetch', whole(`const load = (id) => ask('/product/' + id);\n${TITLE}`, THREE)],
  query: ['세 컴포넌트가 같은 DB 조회', whole(`${db}const load = (id) => query('/product/' + id);\n${TITLE}`, THREE)],
  cached: ['DB 조회를 React의 cache로 감쌈', whole(`${db}const load = cache((id) => query('/product/' + id));\n${TITLE}`, THREE)],
  each: ['후기 20개가 저마다 쓴 사람을 조회', whole(`${authors}async function Author({ id }) { const it = await ask('/user/' + id); return <p>{it.name}</p>; }\n`, '<>{ids.map((id) => <Author key={id} id={id} />)}</>')],
  batch: ['쓴 사람 20명을 한 번에 조회', whole(`${authors}async function Authors() { const it = await ask('/users?ids=' + ids.join()); return <p>{it.name}</p>; }\n`, '<Authors />')],
};
const serve = async (name, ways, work) => {
  const api = await startApi(() => ({ name: '머그컵', seller: 'S1' }), { delay: DELAY });
  const site = makeSite(name, Object.fromEntries(Object.entries(ways).map(([path, [, code]]) => [`app/${path}/page.js`, code])), { env: { API: api.url } });
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url, api); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); api.close(); }
};
const ask = async (url) => { const from = performance.now(); await (await fetch(url)).text(); return performance.now() - from; };
const measure = async (url, api, path) => {
  await ask(`${url}/${path}`);
  api.hits.length = 0;
  const took = await ask(`${url}/${path}`);
  return [`${(took / 1000).toFixed(1)}초`, `${api.hits.length}번`];
};
export const T1 = () => serve('waterfall', WAYS, async (url, api) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(WAYS)) rows.push([label, ...await measure(url, api, path)]);
  return rows;
});
export const T2 = () => serve('same', SAME, async (url, api) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(SAME)) rows.push([label, (await measure(url, api, path))[1]]);
  return rows;
});
