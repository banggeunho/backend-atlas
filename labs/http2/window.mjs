// 1MB 응답 하나를 받으면서 스트림의 창과 연결의 창을 따로 바꾼다.
import { control, median, openH2 } from './clients.mjs';

const SIZE = 1_000_000;
const ROUNDS = 5;
const LARGE = 1_048_576;
const CASES = [
  ['둘 다 기본값', {}],
  ['스트림만 1MB', { streamWindow: LARGE }],
  ['연결만 1MB', { connectionWindow: LARGE }],
  ['둘 다 1MB', { streamWindow: LARGE, connectionWindow: LARGE }],
];

const measure = async (windows) => {
  const client = await openH2(windows);
  await client.get({ size: SIZE });
  const times = [];
  for (let i = 0; i < ROUNDS; i += 1) {
    const start = performance.now();
    await client.get({ size: SIZE });
    times.push(performance.now() - start);
  }
  client.close();
  return `${Math.round(median(times))}ms`;
};

await control('/net?delay=40&loss=0');
console.log('늘린 창\t1MB 완료');
for (const [name, windows] of CASES) console.log(`${name}\t${await measure(windows)}`);
