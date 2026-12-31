// 화면에 없는 원가가 응답이나 JS에 실려 가는지, 로그인 확인을 둔 곳마다 무엇이 막히는지 본다. 모두 우리 사이트를 우리 브라우저로 연 것이다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/12-exposure');
const COST = '7,310';
const KEY = 'lab-value-4821';
const DB = `const product = { id: '7', name: '머그컵', price: '12,000', cost: '${COST}' };
export const db = { product: { find: async () => product } };
`;
const card = "'use client';\nexport function Card({ product, admin }) { return <p>{product.name} {product.price}원 {admin && product.cost}</p>; }\n";
const page = (inside, more = '') => `import { connection } from 'next/server';
import { Suspense } from 'react';
import { db } from '../db.js';
import { Card } from '../card.js';
${more}
async function Live() { await connection(); const product = await db.product.find(); ${inside} }
export default function Page() { return <Suspense fallback="…"><Live /></Suspense>; }
`;
const CARRY = {
  whole: ['클라이언트에 상품을 통째로 넘김', page('return <Card product={product} />;')],
  hidden: ['관리자일 때만 보이게 숨김', page('return <Card product={product} admin={false} />;')],
  server: ['서버 컴포넌트에서만 씀', page('return <p>{product.name} {product.price}원</p>;')],
  picked: ['필요한 칸만 골라 넘김', page('return <Card product={toCard(product)} />;', book.codeOf('보여 줄 칸만 고르기'))],
  env: ['NEXT_PUBLIC_이 붙은 환경 변수', "'use client';\nexport default function Page() { return <button onClick={() => { globalThis.used = process.env.NEXT_PUBLIC_KEY; }}>보내기</button>; }\n"],
};
const orders = "import { cookies } from 'next/headers';\nconst rows = (globalThis.rows ??= {});\n";
const open = `${orders}export const loadOrders = async () => '주문 목록';
export const cancel = async (who) => { rows[who] = true; };
export const isCancelled = (who) => Boolean(rows[who]);
`;
const checked = `${orders}const findUser = async (session) => (session ? { id: 'u1' } : null);
${book.codeOf('데이터 옆에서 확인하기')}
export const loadOrders = async () => { await requireUser(); return '주문 목록'; };
export const cancel = async (who) => { await requireUser(); rows[who] = true; };
export const isCancelled = (who) => Boolean(rows[who]);
`;
const place = (name, data) => ({
  [`app/${name}/data.js`]: data,
  [`app/${name}/actions.js`]: `'use server';\nimport { cancel } from './data.js';\nexport async function cancelOrder() { await cancel('${name}'); }\n`,
  [`app/${name}/admin/page.js`]: `import { Suspense } from 'react';\nimport { connection } from 'next/server';\nimport { loadOrders } from '../data.js';\nasync function List() { await connection(); return <p>{await loadOrders()}</p>; }\nexport default function Page() { return <Suspense fallback="…"><List /></Suspense>; }\n`,
  [`app/${name}/my/page.js`]: "import { cancelOrder } from '../actions.js';\nexport default function Page() { return <form action={cancelOrder}><button>취소</button></form>; }\n",
  [`app/${name}/state/route.js`]: `import { connection } from 'next/server';\nimport { isCancelled } from '../data.js';\nexport async function GET() { await connection(); return Response.json(isCancelled('${name}')); }\n`,
});
const FILES = {
  'app/db.js': DB, 'app/card.js': card,
  ...Object.fromEntries(Object.entries(CARRY).map(([path, [, code]]) => [`app/${path}/page.js`, code])),
  ...place('menu', open), ...place('gate', open), ...place('data', checked),
  'app/login/page.js': 'export default function Login() { return <p>로그인해 주세요</p>; }\n',
  'proxy.js': `import { NextResponse } from 'next/server';\n${book.codeOf('주소 앞에서 거르기').replace("'/admin/:path*'", "'/gate/admin/:path*'")}\n`,
};
const serve = async (work) => {
  const site = makeSite('exposure', FILES, { env: { NEXT_PUBLIC_KEY: KEY } });
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
const carried = async (url, path) => {
  const html = await (await fetch(`${url}/${path}`)).text();
  const files = [...new Set(html.match(/\/_next\/static\/[^"'\\ ]+\.js/g))];
  const scripts = await Promise.all(files.map(async (file) => (await fetch(url + file)).text()));
  const secret = path === 'env' ? KEY : COST;
  return html.includes(secret) ? 'HTML에 실림' : scripts.some((text) => text.includes(secret)) ? 'JS에 실림' : '안 실림';
};
export const T1 = () => serve(async (url) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(CARRY)) {
    const seen = await withBrowser(async (browser) => { await browser.open(`${url}/${path}`, 900); return browser.run('document.body.innerText'); });
    rows.push([label, seen.includes(COST) || seen.includes(KEY) ? '보임' : '안 보임', await carried(url, path)]);
  }
  return rows;
});
const PLACES = { menu: '메뉴에서 링크만 숨김', gate: 'proxy에서 /admin만 확인', data: '조회와 바꾸는 함수 안에서 확인' };
export const T2 = () => serve(async (url) => {
  const rows = [];
  for (const [name, label] of Object.entries(PLACES)) {
    rows.push(await withBrowser(async (browser) => {
      await browser.open(`${url}/${name}/admin`, 1_200);
      const list = (await browser.run('document.body.innerText')).includes('주문 목록') ? '보임' : '막힘';
      await browser.open(`${url}/${name}/my`, 900);
      await browser.run("document.querySelector('button').click()", 700);
      const done = await (await fetch(`${url}/${name}/state`)).json();
      return [label, list, done ? '취소됨' : '막힘'];
    }));
  }
  return rows;
});
