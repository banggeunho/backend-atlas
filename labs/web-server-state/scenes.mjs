// 상품을 담은 뒤 윗줄의 개수가 어떻게 되는지, 값을 두는 곳마다 진짜 Chrome으로 본다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/10-server-state');
const CART = `const carts = (globalThis.carts ??= {});
export const count = (who) => carts[who]?.count ?? 0;
export const add = (who) => { carts[who] = { count: count(who) + 1 }; };
`;
const ROUTE = `import { add, count } from '../../cart.js';
const who = (request) => new URL(request.url).searchParams.get('who');
export async function GET(request) { return Response.json({ count: count(who(request)) }); }
export async function POST(request) { add(who(request)); return Response.json({ ok: true }); }
`;
const calls = (who) => `const readCart = async () => { globalThis.reads = (globalThis.reads ?? 0) + 1; return (await fetch('/api/cart?who=${who}')).json(); };
const addToCart = () => fetch('/api/cart?who=${who}', { method: 'POST' });
`;
const body = "<main><b><CartBadge /></b><AddButton /></main>";
const copied = `'use client';
import { useEffect, useState } from 'react';
${calls('copied')}
const useCart = () => { const [cart, setCart] = useState({ count: 0 }); useEffect(() => { readCart().then(setCart); }, []); return [cart, setCart]; };
function CartBadge() { const [cart] = useCart(); return <i>{cart.count}</i>; }
function AddButton() { const [cart, setCart] = useCart(); return <button onClick={async () => { await addToCart(); setCart({ count: cart.count + 1 }); }}>담기</button>; }
export default function Page() { return ${body}; }
`;
const query = (who, onSuccess) => `'use client';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
${calls(who)}
const client = new QueryClient();
${book.codeOf('윗줄의 개수')}
${onSuccess ? book.codeOf('담고 나서 낡았다고 알리기') : "function AddButton() { const add = useMutation({ mutationFn: addToCart }); return <button onClick={() => add.mutate()}>담기</button>; }"}
export default function Page() { return <QueryClientProvider client={client}>${body}</QueryClientProvider>; }
`;
const server = {
  'app/server/page.js': `import { Suspense } from 'react';
import { connection } from 'next/server';
import { count } from '../cart.js';
import { addToCart } from './actions.js';
async function CartBadge() { await connection(); return <i>{count('server')}</i>; }
function AddButton() { return <form action={addToCart}><button>담기</button></form>; }
export default function Page() { return <main><b><Suspense fallback="…"><CartBadge /></Suspense></b><AddButton /></main>; }
`,
  'app/server/actions.js': `'use server';\nimport { refresh } from 'next/cache';\nimport { add } from '../cart.js';\nconst db = { cart: { add: async () => add('server') } };\n${book.codeOf('서버 액션으로 담기')}\n`,
};
const three = (each) => `'use client';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
${calls('three')}
const client = new QueryClient();
function Count() { ${each} return <i>{cart?.count ?? 0}</i>; }
export default function Page() { return <QueryClientProvider client={client}><b><Count /></b><Count /><Count /></QueryClientProvider>; }
`;
const FILES = {
  'app/cart.js': CART, 'app/api/cart/route.js': ROUTE,
  'app/copied/page.js': copied, 'app/forgot/page.js': query('forgot', false), 'app/told/page.js': query('told', true), ...server,
  'app/lost/page.js': query('lost', true).replace("{ method: 'POST' });", "{ method: 'POST' }).then(() => { throw new Error('답을 잃음'); });"),
  'app/three0/page.js': three('const [cart, setCart] = useState(null); useEffect(() => { readCart().then(setCart); }, []);'),
  'app/three1/page.js': three("const { data: cart } = useQuery({ queryKey: ['cart'], queryFn: readCart });"),
};
const WAYS = { copied: '컴포넌트마다 상태에 복사', forgot: '조회 도구, 담은 것을 안 알림', told: '조회 도구, 담고 나서 알림', server: '서버가 그림, refresh()' };
const serve = async (work) => {
  const site = makeSite('server-state', FILES);
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
const BADGE = "document.querySelector('b').innerText";
const PRESS = "document.querySelector('button').click()";
const BACK = "document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))";
export const T1 = () => serve((url) => withBrowser(({ open: openMine, run: runMine }) => withBrowser(async ({ open: openOther, run: runOther }) => {
  const rows = [];
  for (const [path, label] of Object.entries(WAYS)) {
    await openMine(`${url}/${path}`, 900);
    await runMine(PRESS, 600);
    const added = await runMine(BADGE);
    await openOther(`${url}/${path}`, 900);
    await runOther(PRESS, 600);
    await runMine(BACK, 600);
    rows.push([label, `${added}개`, `${await runMine(BADGE)}개`]);
  }
  return rows;
})));
export const T2 = () => serve((url) => withBrowser(async ({ open, run }) => {
  const rows = [];
  for (const [path, label] of [['three0', '컴포넌트마다 effect로 조회'], ['three1', '같은 이름으로 조회 도구에 물음']]) {
    await open(`${url}/${path}`, 900);
    rows.push([label, `${await run('globalThis.reads')}번`]);
  }
  return rows;
}));
// 서버에는 담겼는데 답만 잃은 뒤의 윗줄
export const afterLost = () => serve((url) => withBrowser(async ({ open, run }) => {
  await open(`${url}/lost`, 900);
  await run(PRESS, 600);
  return run(BADGE);
}));
