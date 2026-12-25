// 응답 여섯 개를 10ms 간격으로 받으면서 2번 응답의 본문이 든 패킷만 한 번 버린다.
import { control, median, openH1, openH2 } from './clients.mjs';

const ROUNDS = 10;
const IDS = [1, 2, 3, 4, 5, 6];
const LOST = 2;
const SIZE = 1000;

const timed = async (client, start, params) => {
  await client.get(params);
  return performance.now() - start;
};

const send = (client, lose) => {
  const start = performance.now();
  return Promise.all(IDS.map((id) => {
    const mark = lose && id === LOST ? { mark: 1 } : {};
    return timed(client, start, { size: SIZE, wait: id * 10, ...mark });
  }));
};

const measure = async (open, lose) => {
  const rounds = [];
  let dropped = 0;
  for (let i = 0; i < ROUNDS; i += 1) {
    const client = await open();
    await send(client, false);
    await control('/drop-once');
    rounds.push(await send(client, lose));
    dropped += Number(await control('/dropped'));
    client.close();
  }
  return { times: IDS.map((_, i) => `${Math.round(median(rounds.map((r) => r[i])))}ms`), dropped };
};

const CASES = [
  ['1.1 정상', () => openH1(6), false],
  ['1.1 손실', () => openH1(6), true],
  ['2 정상', () => openH2(), false],
  ['2 손실', () => openH2(), true],
];

await control('/net?delay=40&loss=0');
const results = [];
for (const [, open, lose] of CASES) results.push(await measure(open, lose));
console.log(['요청', ...CASES.map(([name]) => name)].join('\t'));
IDS.forEach((id, i) => console.log([`${id}번`, ...results.map((r) => r.times[i])].join('\t')));
console.log(`\n버린 패킷(${ROUNDS}회 합계): ${results.map((r) => r.dropped).join(', ')}`);
