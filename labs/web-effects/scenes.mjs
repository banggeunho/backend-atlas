// 느린 상품을 고른 뒤 바로 빠른 상품을 고른다. effect를 정리하지 않으면 무엇이 남는지 진짜 Chrome으로 본다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/05-effects');
const HEAD = "'use client';\nimport { useEffect, useState } from 'react';\n";
// 머그컵(a)은 0.6초, 접시(b)는 0.05초 만에 답한다
const API = `const goods = { a: { price: '12,000', wait: 600 }, b: { price: '30,000', wait: 50 } };
export async function GET(request, { params }) {
  const { price, wait } = goods[(await params).id];
  await new Promise((done) => { setTimeout(done, wait); });
  return Response.json({ price });
}
`;
const pickPage = (code, key = '') => `${HEAD}${code}
export default function Page() {
  const [id, setId] = useState(null);
  return <main><button onClick={() => setId('a')}>머그컵</button><button onClick={() => setId('b')}>접시</button>{id && <Price id={id}${key} />}</main>;
}
`;
const RACES = {
  none: ['정리 없음', pickPage(book.codeOf('고른 상품의 가격'))],
  ignore: ['늦은 답을 버림', pickPage(book.codeOf('늦은 답을 버리기'))],
  abort: ['요청을 끊음', pickPage(book.codeOf('요청을 끊기'))],
};
const TIMER = (clean) => `function Clock() {
  useEffect(() => {
    const timer = setInterval(() => { globalThis.ticks = (globalThis.ticks ?? 0) + 1; }, 100);
    ${clean ? 'return () => clearInterval(timer);' : ''}
  }, []);
  return <p>열림</p>;
}`;
const timerPage = (clean) => `${HEAD}${TIMER(clean)}
export default function Page() {
  const [open, setOpen] = useState(false);
  return <main><button onClick={() => setOpen(!open)}>창</button>{open && <Clock />}</main>;
}
`;
const depPage = (deps) => `${HEAD}export default function Page() {
  const [note, setNote] = useState('');
  const filter = { size: 'L' };
  useEffect(() => { globalThis.loads = (globalThis.loads ?? 0) + 1; }, [${deps}]);
  return <input value={note} onChange={(event) => setNote(event.target.value)} />;
}
`;
const sumPage = (body) => `${HEAD}export default function Page() {
  const [count, setCount] = useState(1);
  ${body}
  globalThis.draws = (globalThis.draws ?? 0) + 1;
  return <button onClick={() => setCount(count + 1)}>{total}</button>;
}
`;
const PAIRS = {
  timer: [timerPage(false), timerPage(true)],
  dep: [depPage('filter'), depPage('filter.size')],
  sum: [sumPage('const [total, setTotal] = useState(12000);\n  useEffect(() => { setTotal(count * 12000); }, [count]);'), sumPage('const total = count * 12000;')],
};
const FILES = {
  'app/api/price/[id]/route.js': API,
  ...Object.fromEntries(Object.entries(RACES).map(([path, [, code]]) => [`app/${path}/page.js`, code])),
  ...Object.fromEntries(Object.entries(PAIRS).flatMap(([name, pair]) => pair.map((code, i) => [`app/${name}${i}/page.js`, code]))),
};
const press = (word) => `[...document.querySelectorAll('button')].find((one) => one.innerText.includes('${word}')).click()`;
const type = (text) => `(() => { const box = document.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, '${text}'); box.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const WATCH = "globalThis.ends = []; const real = globalThis.fetch; globalThis.fetch = (...all) => { const i = ends.push('가는 중') - 1; return real(...all).then((ok) => { ends[i] = '끝까지 감'; return ok; }, (error) => { ends[i] = '끊김'; throw error; }); };";
const serve = async (name, files, work) => {
  const site = makeSite(name, files);
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
const visit = (url, work) => withBrowser(async (browser) => { await browser.open(url, 900); return work(browser.run); });

export const T1 = () => serve('races', FILES, async (url) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(RACES)) {
    rows.push([label, ...await visit(`${url}/${path}`, async (run) => {
      await run(WATCH);
      await run(press('머그컵'), 100);
      await run(press('접시'), 1_200);
      return [await run("document.querySelector('b').innerText"), await run('ends[0]')];
    })]);
  }
  return rows;
});
const COUNTS = {
  timer: ['창을 세 번 열고 닫은 뒤 도는 타이머', async (run) => {
    for (let i = 0; i < 6; i += 1) await run(press('창'), 40);
    await run('globalThis.ticks = 0', 1_050);
    return `${Math.round(await run('ticks') / 10)}개`;
  }],
  dep: ['상관없는 글자 셋을 친 동안 다시 조회', async (run) => {
    await run('globalThis.loads = 0');
    for (const text of ['가', '가나', '가나다']) await run(type(text), 60);
    return `${await run('loads')}번`;
  }],
  // 처음 누를 때는 React가 한 번 더 불러 확인하므로 두 번째 누름을 센다
  sum: ['수량을 한 번 바꿀 때 그린 횟수', async (run) => {
    await run(press('12000'), 150);
    await run('globalThis.draws = 0');
    await run(press('24000'), 150);
    return `${await run('draws')}번`;
  }],
};
export const T2 = () => serve('effects', FILES, async (url) => {
  const rows = [];
  for (const [name, [label, count]] of Object.entries(COUNTS)) {
    const seen = [];
    for (const side of [0, 1]) seen.push(await visit(`${url}/${name}${side}`, count));
    rows.push([label, ...seen]);
  }
  return rows;
});
// 접시의 가격이 보일 때 느린 머그컵을 고르고 0.2초 뒤에 보이는 글
export const whileWaiting = () => serve('waiting', FILES, async (url) => {
  const seen = [];
  for (const path of Object.keys(RACES)) {
    seen.push(await visit(`${url}/${path}`, async (run) => {
      await run(press('접시'), 400);
      await run(press('머그컵'), 200);
      return run("document.querySelector('b').innerText");
    }));
  }
  return seen;
});
