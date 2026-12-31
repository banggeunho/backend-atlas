// 가격을 고치고 캐시를 버리는 방법마다 고친 사람과 다음 손님이 보는 값을 본다. 서버 두 대는 같은 사이트를 두 번 띄운 것이다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startApi } from '../web-common/api.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/09-revalidate');
const WAYS = {
  time: ['시간만 정함(1초 지난 뒤)', ''],
  max: ["revalidateTag(이름표, 'max')", "revalidateTag('max', 'max');"],
  zero: ['revalidateTag(이름표, { expire: 0 })', "revalidateTag('zero', { expire: 0 });"],
  update: ['updateTag(이름표)', "updateTag('update');"],
  path: ['revalidatePath(주소)', "revalidatePath('/path');"],
};
const page = (name) => `import { cacheLife, cacheTag } from 'next/cache';
import { save } from './actions.js';
async function Price() {
  'use cache';
  cacheTag('${name}');
  cacheLife(${name === 'time' ? '{ stale: 60, revalidate: 1, expire: 3600 }' : "'max'"});
  const { price } = await (await fetch(process.env.API + '/${name}')).json();
  return <b>{price}원</b>;
}
export default function Page() { return <main><Price /><form action={save}><button>고치기</button></form></main>; }
`;
const actions = (name, line) => `'use server';
import { revalidatePath, revalidateTag, updateTag } from 'next/cache';
export async function save() { await fetch(process.env.API + '/${name}', { method: 'POST' }); ${line} }
`;
const files = {
  ...Object.fromEntries(Object.entries(WAYS).flatMap(([name, [, line]]) => [[`app/${name}/page.js`, page(name)], [`app/${name}/actions.js`, actions(name, line)]])),
  'app/both/page.js': page('both'), 'app/both/actions.js': actions('both', ''),
  'app/purge/route.js': `import { revalidateTag } from 'next/cache';\n${book.codeOf('버려 달라는 요청을 받는 곳')}\n`,
};
const KEY = 'only-for-lab';
const priceIn = (text) => `${text.replaceAll('<!-- -->', '').match(/(\d\d,000)/)?.[1] ?? '없음'}원`;
const visit = async (url) => { const seen = priceIn(await (await fetch(url)).text()); await sleep(300); return seen; };
const withShop = async (servers, work) => {
  const prices = {};
  const api = await startApi(({ pathname }, { method }) => {
    if (method === 'POST') prices[pathname] = '15,000';
    return { price: prices[pathname] ?? '12,000' };
  });
  const site = makeSite('revalidate', files, { env: { API: api.url, PURGE_KEY: KEY } });
  const running = [];
  try {
    await site.build();
    for (let i = 0; i < servers; i += 1) running.push(await site.start());
    return await work({ urls: running.map((one) => one.url), api });
  } finally { for (const one of running) await one.stop(); await sleep(50); site.clean(); api.close(); }
};
export const T1 = () => withShop(1, async ({ urls: [url] }) => {
  const rows = [];
  for (const [name, [label]] of Object.entries(WAYS)) {
    await visit(`${url}/${name}`); await visit(`${url}/${name}`);
    if (name === 'time') await sleep(1_100);
    const mine = await withBrowser(async ({ open, run }) => {
      await open(`${url}/${name}`, 900);
      await run("document.querySelector('button').click()", 700);
      return priceIn(await run('document.body.innerText'));
    });
    if (name === 'time') await sleep(1_100);
    rows.push([label, mine, await visit(`${url}/${name}`), await visit(`${url}/${name}`)]);
  }
  return rows;
});
const purge = (url) => fetch(`${url}/purge`, { method: 'POST', headers: { authorization: KEY }, body: JSON.stringify({ tag: 'both' }) });
export const T2 = () => withShop(2, async ({ urls, api }) => {
  const look = async () => Promise.all(urls.map((url) => visit(`${url}/both`)));
  await look();
  await fetch(`${api.url}/both`, { method: 'POST' });
  await purge(urls[0]);
  const one = await look();
  await purge(urls[1]);
  return [['한 대에만 버려 달라고 함', ...one], ['두 대 모두에 버려 달라고 함', ...await look()]];
});
