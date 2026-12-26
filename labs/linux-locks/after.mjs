import { measure } from './bench.mjs';
import { positiveInteger } from './settings.mjs';

const ms = positiveInteger('MS', process.env.MS ?? 1500);
const NAMES = {
  whole: '락 하나로 전체', short: '락을 짧게', sharded: '락을 16개로', batched: '락 하나, 1,000건씩', atomic: '원자 연산', own: '스레드마다 따로', owner: '한 스레드에 맡기기',
};
const perSecond = ({ perSecond: n }) => `${Math.round(n / 10000).toLocaleString('en-US')}만`;
// 워커 8개가 1초 동안 스스로 CPU를 내놓은 횟수의 합. 락을 기다린 것만 센 값이 아니다.
const switches = ({ sleepsPerSecond: n }) => (n >= 10000 ? `${(n / 10000).toFixed(1)}만` : `${Math.round(n).toLocaleString('en-US')}`);

console.log(['방법', '1개', '4개', '8개', '전환(8개 합, 1초)', 'CPU'].join('\t'));
for (const strategy of Object.keys(NAMES)) {
  const results = [];
  for (const threads of [1, 4, 8]) results.push(await measure({ strategy, threads, ms }));
  if (results.some((r) => r.done !== r.kept)) throw new Error(`${strategy}: 기록이 사라짐`);
  console.log([NAMES[strategy], ...results.map(perSecond), switches(results.at(-1)), `${results.at(-1).cpus.toFixed(1)}개`].join('\t'));
}
