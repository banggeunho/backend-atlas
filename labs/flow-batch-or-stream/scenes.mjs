// 초마다 100건이 들어올 때, 도는 간격에 따라 가장 늦게 보이는 줄과 하루에 도는 시간을 계산한다. 시작에 40초, 초당 2,000건 처리는 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/01-batch-or-stream');
const RATE = 100;
const START = 40;
const SPEED = 2_000;
const DAY = 86_400;
const clock = (seconds) => {
  const whole = Math.round(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return [h && `${h}시간`, m && `${m}분`, !h && s && `${s}초`].filter(Boolean).join(' ');
};
/** 하루 동안 돌린다. 앞의 것이 끝나지 않았으면 끝난 뒤 바로 시작한다 */
export const run = (every, start = START) => {
  let [free, taken, worst, busy] = [0, 0, 0, 0];
  for (let due = every; due <= DAY * 2; due += every) {
    const begin = Math.max(due, free);
    if (begin > due + every) continue;
    const work = start + ((begin - taken) * RATE) / SPEED;
    worst = Math.max(worst, begin + work - taken);
    [free, taken, busy] = [begin + work, begin, busy + work];
  }
  return { worst, busy: Math.min(DAY, busy / 2) };
};
export const T1 = () => [['하루', DAY], ['한 시간', 3600], ['5분', 300], ['1분', 60], ['10초', 10]].map(([label, every]) => {
  const { worst, busy } = run(every);
  return [label, clock(worst), clock(busy)];
}).concat([['늘 켜 두고 1초마다', clock(run(1, 0).worst), '24시간']]);
export const T2 = async () => {
  const { catchUp } = await book.evaluate('따라잡는 데 걸리는 시간', {}, ['catchUp']);
  return [110, 150, 200, 2000].map((max) => [`초당 ${max.toLocaleString('en-US')}건`, clock(catchUp({ stopped: 3600, incoming: RATE, max }))]);
};
export const never = async () => (await book.evaluate('따라잡는 데 걸리는 시간', {}, ['catchUp'])).catchUp({ stopped: 60, incoming: 100, max: 100 });
