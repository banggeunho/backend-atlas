// 가격을 고친 뒤 겹마다 무엇이 보이는지 본다. 앞단 캐시는 1분 동안 HTML을 간직하는 작은 서버로 흉내 낸다.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startApi } from '../web-common/api.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/08-cache');
const files = {
  'app/page.js': "import Link from 'next/link';\nexport default function Home() { return <main><p>첫 화면</p><Link href=\"/cup\">머그컵</Link></main>; }\n",
  'app/cup/page.js': `import Link from 'next/link';\nimport { cacheLife, cacheTag } from 'next/cache';\nconst API = process.env.API;\n${book.codeOf('간직하는 가격')}\nexport default function Cup() { return <main><Price id="7" /><Link href="/">첫 화면</Link></main>; }\n`,
  'app/purge/route.js': "import { revalidateTag } from 'next/cache';\nexport async function POST() { revalidateTag('price', { expire: 0 }); return Response.json({ ok: true }); }\n",
};
export const frontCache = async (target) => {
  const kept = new Map();
  const server = createServer(async (request, response) => {
    if (!kept.has(request.url)) kept.set(request.url, await (await fetch(target + request.url)).text());
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(kept.get(request.url));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
};
const priceIn = (text) => `${text.match(/(\d\d,000)/)?.[1] ?? '없음'}원`;
const htmlPrice = async (url) => priceIn((await (await fetch(url)).text()).replaceAll('<!-- -->', ''));
const press = (word) => `[...document.querySelectorAll('a')].find((one) => one.innerText.includes('${word}')).click()`;
const TEXT = 'document.body.innerText';

const withShop = async (work) => {
  const shop = { price: '12,000' };
  const api = await startApi(() => ({ price: shop.price }));
  const site = makeSite('layers', files, { env: { API: api.url } });
  try {
    await site.build();
    const running = await site.start();
    const front = await frontCache(running.url);
    try { return await work({ shop, api, url: running.url, front: front.url }); } finally { front.close(); await running.stop(); await sleep(50); }
  } finally { site.clean(); api.close(); }
};
const LAYERS = ['API에 바로 물음', '주소를 새로 엶', '앞단 캐시를 거쳐 엶', '열어 둔 탭에서 링크로 다시 감', '열어 둔 화면을 그대로 둠'];
export const T1 = () => withShop(({ shop, api, url, front }) => withBrowser(({ open: openA, run: runA }) => withBrowser(async ({ open: openB, run: runB }) => {
  await htmlPrice(`${front}/cup`);
  await openA(`${url}/`, 900);
  await runA(press('머그컵'), 600);
  await runA(press('첫 화면'), 600);
  await openB(`${url}/cup`, 900);
  const look = async () => {
    await runA(press('머그컵'), 700);
    const linked = priceIn(await runA(TEXT));
    await runA(press('첫 화면'), 500);
    return [`${(await (await fetch(api.url)).json()).price}원`, await htmlPrice(`${url}/cup`), await htmlPrice(`${front}/cup`), linked, priceIn(await runB(TEXT))];
  };
  shop.price = '15,000';
  const before = await look();
  await fetch(`${url}/purge`, { method: 'POST' });
  const after = await look();
  return LAYERS.map((name, i) => [name, before[i], after[i]]);
})));
export const promised = () => withShop(async ({ url }) => (await fetch(`${url}/cup`)).headers.get('cache-control'));
