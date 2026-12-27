// 상품 서버. 부모와 IPC로 준비, 메모리 확인, 스냅샷을 주고받는다. MODE: leak | map | fixed
// 부모 없이 PORT로 띄우면(cost) 같은 일을 HTTP로 시킨다. 실습에서만 여는 주소다.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { writeHeapSnapshot } from 'node:v8';
import { prices, watchForever, watchUntilClose } from './prices.mjs';
import { createRecent, createUnlimited } from './recent.mjs';

const { MODE = 'leak', MAX = '2000', PORT = '0' } = process.env;
const recent = MODE === 'leak' ? createUnlimited() : createRecent(Number(MAX), 30 * 60_000);
setInterval(recent.sweep, 60_000).unref();
const watch = MODE === 'fixed' ? watchUntilClose : watchForever;

// DB의 답을 흉내 낸다. 요청마다 새 객체가 생긴다.
const ROW = JSON.stringify({
  name: '면 티셔츠', price: 19_000, description: '상품 설명 '.repeat(60),
  options: Array.from({ length: 12 }, (_, i) => ({ color: `색상 ${i}`, size: 'M', stock: i * 3, price: 19_000 + i })),
});
const loadItem = (id) => ({ id, ...JSON.parse(ROW) });

const handle = (request, response) => {
  const url = new URL(request.url, 'http://shop');
  if (url.pathname in ADMIN) return ADMIN[url.pathname](response);
  if (url.pathname === '/health') return response.end('ok');
  const item = loadItem(Number(url.searchParams.get('id')));
  if (url.pathname === '/prices') return watch(item, response);
  recent.add(url.searchParams.get('visitor'), item);
  response.end(JSON.stringify({ id: item.id, price: item.price }));
};

const read = async () => {
  for (let i = 0; i < 3; i += 1) {
    globalThis.gc();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { heap: process.memoryUsage().heapUsed, visits: recent.size(), listeners: prices.listenerCount('change') };
};
const snapshot = ({ file }) => {
  const startedAt = performance.now();
  writeHeapSnapshot(file);
  return performance.now() - startedAt;
};
const ANSWERS = { read, snapshot };
// 이 컨테이너가 지금까지 쓴 메모리의 최댓값(파일 캐시도 들어 있다)
const peak = async () => Number(await readFile('/sys/fs/cgroup/memory.peak', 'utf8'));
const reply = (ask) => async (response) => response.end(JSON.stringify(await ask()));
const ADMIN = process.send ? {} : {
  '/read': reply(async () => ({ ...(await read()), peak: await peak() })),
  '/snapshot': reply(() => snapshot({ file: '/tmp/cost.heapsnapshot' })),
};

const server = createServer(handle);
server.listen(Number(PORT), () => process.send?.({ port: server.address().port }));
process.on('message', async (message) => process.send({ answer: await ANSWERS[message.ask](message) }));
