// 스레드가 하나여도 읽기와 쓰기 사이에 await가 있으면 다른 요청이 끼어든다.
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const createCoupons = (left) => {
  const read = async () => { await sleep(1); return left; };
  const write = async (value) => { await sleep(1); left = value; };
  let issued = 0;
  let last = Promise.resolve();

  const issue = async () => {
    const now = await read();
    if (now <= 0) return;
    await write(now - 1);
    issued += 1;
  };
  // 앞 요청이 성공하든 실패하든 끝난 뒤에 시작한다.
  const issueInTurn = () => {
    const mine = last.then(issue);
    last = mine.catch(() => {});
    return mine;
  };
  return { issue, issueInTurn, result: () => ({ issued, left }) };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log(['방법', '요청', '발급', '남은 수'].join('\t'));
  for (const [name, method] of [['그냥 await', 'issue'], ['한 줄로 세움', 'issueInTurn']]) {
    const coupons = createCoupons(10);
    await Promise.all(Array.from({ length: 20 }, () => coupons[method]()));
    const { issued, left } = coupons.result();
    console.log([name, '20건', `${issued}건`, `${left}장`].join('\t'));
  }
}
