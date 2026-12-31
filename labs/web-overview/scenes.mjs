// JS 파일이 늦게 오는 동안 무엇이 되고 무엇이 안 되는지 진짜 Chrome으로 본다. 호스트에서 돌린다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { slowScripts, withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/00-overview');
const LATE = 3_000;
const FILES = {
  'app/page.js': book.codeOf('상품 페이지'),
  'app/button.js': book.codeOf('담기 버튼'),
  'app/actions.js': "'use server';\nimport { redirect } from 'next/navigation';\nexport async function subscribe() { redirect('/done'); }\n",
  'app/done/page.js': 'export default function Done() { return <p>신청됨</p>; }\n',
  'app/reviews/page.js': 'export default function Reviews() { return <p>후기 목록</p>; }\n',
};
const TEXT = 'document.body.innerText';
const click = (word) => `[...document.querySelectorAll('a, button')].find((one) => one.innerText.includes('${word}')).click()`;
const ACTS = [
  ['상품 이름이 보이나', async ({ run }) => ((await run(TEXT)).includes('머그컵') ? '보임' : '안 보임')],
  ['후기 링크를 누름', async ({ run }) => { await run(click('후기'), 600); return (await run(TEXT)).includes('후기 목록') ? '넘어감' : '그대로'; }],
  ['알림 신청 폼을 보냄', async ({ run }) => { await run(click('신청'), 600); return (await run(TEXT)).includes('신청됨') ? '신청됨' : '그대로'; }],
  ['담기 버튼을 누름', async ({ run }) => { await run(click('담기'), 300); return (await run(TEXT)).includes('담기 1') ? '담김' : '그대로'; }],
];
const withSlowSite = async (work) => {
  const site = makeSite('overview', FILES);
  await site.build();
  const running = await site.start();
  const front = await slowScripts(running.url, LATE);
  try { return await work(front.url); } finally { front.close(); await running.stop(); await sleep(50); site.clean(); }
};
export const T1 = () => withSlowSite(async (url) => {
  const rows = [];
  for (const [name, act] of ACTS) {
    const seen = [];
    for (const wait of [700, LATE + 2_000]) {
      seen.push(await withBrowser(async (browser) => { await browser.open(url, wait); return act(browser); }));
    }
    rows.push([name, ...seen]);
  }
  return rows;
});
// JS가 오기 전에 세 번 누르고 다 붙은 뒤의 숫자를 읽는다
export const lostClicks = () => withSlowSite((url) => withBrowser(async ({ open, run }) => {
  await open(url, 700);
  await run([1, 2, 3].map(() => click('담기')).join(';'), LATE + 1_500);
  return (await run(TEXT)).match(/담기 (\d+)/)[1];
}));
