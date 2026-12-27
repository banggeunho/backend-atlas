import { placeOrder } from './order.mjs';
import { createConverter } from './photo.mjs';
import { percentile } from './stats.mjs';
import { readUsage } from './usage.mjs';

// 다른 일이 없을 때 사진 한 장과 주문 하나가 쓰는 CPU 시간, 그리고 픽셀을 푼 메모리를 잰다.
const cpuMs = (work) => {
  const before = process.threadCpuUsage();
  work();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1_000;
};
const show = (name, times) => console.log([name, percentile(times, 50).toFixed(1), percentile(times, 95).toFixed(1)].join('\t'));

const MIB = 1024 * 1024;
// anon은 프로세스가 실제로 차지한 메모리, arrayBuffers는 그 가운데 아직 회수되지 않은 버퍼의 합이다.
const print = async (name) => {
  const { anonMiB } = await readUsage();
  const { arrayBuffers, heapTotal } = process.memoryUsage();
  console.log([name, ...[anonMiB, arrayBuffers / MIB, heapTotal / MIB].map((value) => value.toFixed(1))].join('\t'));
};
const convert = createConverter();
const photos = [];
const shrinkOne = (id) => photos.push(cpuMs(() => convert({ id, width: 4_000, height: 3_000 })));

console.log(['때', 'anon', 'arrayBuffers', 'heapTotal'].join('\t'));
await print('시작');
for (let id = 1; id <= 12; id += 1) {
  shrinkOne(id);
  await print(`${id}장 뒤`);
}
globalThis.gc();
await print('gc 직후');
await new Promise((resolve) => setTimeout(resolve, 2_000));
await print('gc 2초 뒤');
for (let id = 13; id <= 34; id += 1) shrinkOne(id);
show('사진 CPU ms', photos.slice(4));
// placeOrder는 첫 await 앞에서 계산을 끝낸다
show('주문 계산 CPU ms', Array.from({ length: 220 }, (_, id) => cpuMs(() => placeOrder(id))).slice(20));
