// 누른 뒤 0.4초짜리 계산을 하는 방법마다 화면이 언제 바뀌고, 이어서 누른 것이 얼마나 기다리는지 진짜 Chrome으로 잰다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/13-bundle');
// 한 줄을 셈하는 데 4밀리초가 드는 것으로 정했다. 100줄이면 0.4초다.
const SUM = 'const sumOne = () => { const until = performance.now() + 4; while (performance.now() < until); return 1; };\nconst rows = Array.from({ length: 100 }, (_, i) => i);\n';
const page = (press, more = '') => `'use client';
import { useState } from 'react';
${SUM}${more}
export default function Page() {
  const [picked, setPicked] = useState(false);
  const [total, setTotal] = useState(0);
  const press = async () => { setPicked(true); ${press} };
  return <main><button onClick={press}>{picked ? '고름' : '고르기'}</button><b>{total}</b></main>;
}
`;
const WORKER = "const work = () => new Promise((done) => { const code = `onmessage = () => { const until = performance.now() + 400; while (performance.now() < until); postMessage(100); }`; const helper = new Worker(URL.createObjectURL(new Blob([code]))); helper.onmessage = ({ data }) => done(data); helper.postMessage(0); });\n";
const WAYS = {
  once: ['한 번에 다 함', page('setTotal(rows.map(sumOne).length);')],
  later: ['화면부터 바꾸고 한 번에 함', page('await nextPaint(); setTotal(rows.map(sumOne).length);', book.codeOf('한 번 비켜 주기'))],
  split: ['조금씩 나눠서 함', page('setTotal(await sumAll(rows));', book.codeOf('조금씩 나눠서 하기'))],
  worker: ['다른 스레드에서 함', page('setTotal(await work());', WORKER)],
};
// 0.2초 뒤에 단추를 누르고, 바뀐 글자가 그려질 때까지와 0.05초 뒤에 온 진짜 누름이 기다린 시간을 적는다
const WATCH = `globalThis.found = { long: 0 };
new PerformanceObserver((list) => { found.long += list.getEntries().length; }).observe({ type: 'longtask' });
let from;
addEventListener('pointerdown', (event) => { found.wait = performance.now() - event.timeStamp; });
const look = () => { if (document.querySelector('button').innerText === '고름') { found.shown = performance.now() - from; return; } requestAnimationFrame(look); };
setTimeout(() => { from = performance.now(); requestAnimationFrame(look); document.querySelector('button').click(); }, 200);`;
const feel = (ms) => (ms > 300 ? '0.3초 넘게' : ms < 100 ? '0.1초 안' : '0.1~0.3초');
export const measure = () => {
  const site = makeSite('bundle', Object.fromEntries(Object.entries(WAYS).map(([path, [, code]]) => [`app/${path}/page.js`, code])));
  return (async () => {
    try {
      await site.build();
      const running = await site.start();
      try {
        const found = [];
        for (const path of Object.keys(WAYS)) {
          found.push(await withBrowser(async ({ call, open, run }) => {
            await open(`${running.url}/${path}`, 1_200);
            await run(WATCH, 250);
            await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: 300, y: 200, button: 'left', clickCount: 1 });
            await sleep(1_300);
            return { ...JSON.parse(await run('JSON.stringify(found)')), total: await run("document.querySelector('b').innerText") };
          }));
        }
        return found;
      } finally { await running.stop(); await sleep(50); }
    } finally { site.clean(); }
  })();
};
export const T1 = async () => {
  const found = await measure();
  return Object.values(WAYS).map(([label], i) => [label, feel(found[i].shown), feel(found[i].wait), `${found[i].long}번`]);
};
