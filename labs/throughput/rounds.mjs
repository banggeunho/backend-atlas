import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { download, median, row, setLink } from './client.mjs';

const RTT = 100;
const RUNS = 3;
const SIZES = [14_000, 15_000, 45_000, 100_000];

// 측정할 요청을 보내기 전에 같은 연결에서 하는 일
const PREPARE = {
  '새 연결': async () => {},
  재사용: (agent) => download(1_000_000, agent),
  '3초 쉼': async (agent) => {
    await download(1_000_000, agent);
    await sleep(3000);
  },
};
const connects = [];

const once = async (bytes, name) => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  await PREPARE[name](agent);
  const { connectMs, responseMs, reused } = await download(bytes, agent);
  agent.destroy();
  if (reused !== (name !== '새 연결')) throw new Error(`${name}: 연결 재사용 여부가 예상과 다름`);
  if (!reused) connects.push(connectMs);
  return responseMs / RTT;
};

const roundTrips = async (bytes, name) => {
  const results = [];
  for (let i = 0; i < RUNS; i++) results.push(await once(bytes, name));
  return median(results).toFixed(2);
};

await setLink({ rtt: RTT });
console.log(`Node.js ${process.version}, RTT ${RTT}ms, 요청부터 응답 끝까지 걸린 시간 / RTT, ${RUNS}번의 중앙값\n`);
row('본문(바이트)', ...Object.keys(PREPARE));
for (const bytes of SIZES) {
  const cells = [];
  for (const name of Object.keys(PREPARE)) cells.push(await roundTrips(bytes, name));
  row(bytes, ...cells);
}
console.log(`\n새 연결의 TCP 연결 시간 / RTT: ${(median(connects) / RTT).toFixed(2)} (위 값에 넣지 않음)`);
