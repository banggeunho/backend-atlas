import http from 'node:http';
import { download, dropped, median, row, serverState, setLink } from './client.mjs';

const BYTES = 3_000_000;
const RUNS = 5;
const small = process.argv[2] === 'small';
const buffer = small ? '작게' : '기본';
const cases = small
  ? [{ rtt: 10 }, { rtt: 50 }]
  : [{ rtt: 10 }, { rtt: 50 }, { rtt: 10, loss: 1 }, { rtt: 50, loss: 1 }];

const goodput = (ms) => ((BYTES * 8) / ms / 1000).toFixed(1);

const measure = async ({ rtt, loss = 0 }) => {
  await setLink({ rtt, loss });
  const { hystart } = await serverState();
  const before = await dropped();
  const times = [];
  for (let i = 0; i < RUNS; i++) times.push((await download(BYTES, new http.Agent(), '?watch')).ms);
  const drops = (await dropped()) - before;
  const after = await serverState();
  return { name: [`${rtt}ms`, `${loss}%`, buffer], times, drops, samples: after.samples, hystart: after.hystart - hystart };
};

const results = [];
for (const c of cases) results.push(await measure(c));

const algorithms = new Set(results.flatMap((r) => r.samples.map((s) => s.algorithm)));
console.log(`Node.js ${process.version}, 혼잡 제어 ${[...algorithms].join(',')}, 회선 100Mbps, 파일 3MB, ${RUNS}번\n`);

row('RTT', '손실', '수신 버퍼', '중앙값(ms)', '범위(ms)', 'Mbps');
for (const { name, times } of results) {
  const range = `${Math.round(Math.min(...times))}~${Math.round(Math.max(...times))}`;
  row(...name, Math.round(median(times)), range, goodput(median(times)));
}

console.log('\n보내는 쪽 소켓을 100ms마다 본 값의 중앙값. HyStart와 버린 패킷(버림)은 합계\n');
row('RTT', '손실', '버퍼', '수신 창', 'cwnd', 'unacked', 'HyStart', '버림');
for (const { name, samples, hystart, drops } of results) {
  const mid = (key) => median(samples.map((s) => s[key]));
  row(...name, mid('sndWnd'), mid('cwnd'), mid('unacked'), hystart, drops);
}
