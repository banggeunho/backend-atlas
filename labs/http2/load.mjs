// 요청 24개를 한꺼번에 시작해 모두 끝날 때까지의 시간을 되풀이해 잰다.
import { control, median, openH1, openH2 } from './clients.mjs';

const COUNT = 24;
const ROUNDS = 9;
// 흐름 제어가 결과에 섞이지 않게 창을 넉넉히 연다
const WINDOW = 4_000_000;
const MODES = [
  { name: '1.1×1', rounds: 3, open: () => openH1(1) },
  { name: '1.1×6', rounds: ROUNDS, open: () => openH1(6) },
  { name: '2×1', rounds: ROUNDS, open: () => openH2({ streamWindow: WINDOW, connectionWindow: WINDOW }) },
];

const runRound = async (client, size) => {
  const start = performance.now();
  const results = await Promise.allSettled(Array.from({ length: COUNT }, () => client.get({ size })));
  return { total: performance.now() - start, failed: results.filter((r) => r.status === 'rejected').length };
};

const readPackets = async () => (await control('/packets')).split(' ').map(Number);

// 예열이 끝난 뒤부터 마지막 회차까지의 패킷만 센다.
const measure = async ({ open, rounds }, size) => {
  const client = await open();
  const warmUp = await runRound(client, size);
  const [sent, dropped] = await readPackets();
  const list = [];
  for (let i = 0; i < rounds; i += 1) list.push(await runRound(client, size));
  const [sentAfter, droppedAfter] = await readPackets();
  client.close();
  const lost = droppedAfter - dropped;
  return { list, warmUpFailed: warmUp.failed, rate: (lost / (sentAfter - sent + lost)) * 100 };
};

const ms = (value) => `${Math.round(value)}ms`;

// 실패가 있는 회차는 빨리 끝난 것처럼 보일 수 있어 시간에서 뺀다.
const describe = (list) => {
  const totals = list.filter((r) => r.failed === 0).map((r) => r.total);
  if (!totals.length) return ['-', '-'];
  return [ms(median(totals)), `${Math.round(Math.min(...totals))}~${ms(Math.max(...totals))}`];
};

let warmUpFailed = 0;
console.log(['조건', '중앙값', '범위', '손실', '실패'].join('\t'));
for (const size of [2000, 20_000]) {
  for (const loss of [0, 2]) {
    await control(`/net?delay=40&loss=${loss}`);
    for (const mode of MODES) {
      const result = await measure(mode, size);
      const failed = result.list.reduce((sum, r) => sum + r.failed, 0);
      warmUpFailed += result.warmUpFailed;
      console.log([`${size / 1000}KB ${loss}% ${mode.name}`, ...describe(result.list), `${result.rate.toFixed(1)}%`, failed].join('\t'));
    }
  }
}
console.log(`\n예열 중 실패한 요청: ${warmUpFailed}개`);
