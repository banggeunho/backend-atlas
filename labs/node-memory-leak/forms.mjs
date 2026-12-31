// 객체를 붙잡는 방법마다 요청 1,000번 뒤 남은 힙을 잰다. 요청 하나는 약 20kB의 정보를 만든다.
import { EventEmitter } from 'node:events';

const load = () => ({ rows: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `상품 ${i}`, price: i * 1.5 })) });
const events = new EventEmitter().setMaxListeners(0);
const hold = [];

const listen = () => {
  const data = load();
  const onChange = () => data.rows.length;
  events.on('change', onChange);
  return onChange;
};
const every = () => {
  const data = load();
  return setInterval(() => data.rows.length, 60_000).unref();
};
// 두 함수가 바깥 변수를 함께 쓰면, 작은 함수만 남겨도 data가 남는다
const makeShared = (id) => {
  const data = load();
  const count = () => data.rows.length;
  count();
  return () => id;
};
const countRows = () => load().rows.length;
const makeSplit = (id) => {
  countRows();
  return () => id;
};
const cache = new Map();
const small = new Map();
const byRequest = new Map();
const weak = new WeakMap();
const addSmall = (id) => {
  small.set(id, load());
  if (small.size > 100) small.delete(small.keys().next().value);
};

const FORMS = {
  'Map 그대로': (id) => cache.set(id, load()),
  'Map 상한 100개': addSmall,
  '리스너 그대로': () => listen(),
  '리스너 제거': () => events.off('change', listen()),
  '타이머 그대로': () => every(),
  '타이머 제거': () => clearInterval(every()),
  '함수 공유 범위': (id) => hold.push(makeShared(id)),
  '함수 범위 나눔': (id) => hold.push(makeSplit(id)),
  '요청 객체를 키로 Map': (id) => byRequest.set({ id }, load()),
  '요청 객체를 키로 WeakMap': (id) => weak.set({ id }, load()),
};
const heap = async () => {
  for (let i = 0; i < 3; i += 1) {
    globalThis.gc();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return process.memoryUsage().heapUsed / 2 ** 20;
};
for (const [name, run] of Object.entries(FORMS)) {
  const before = await heap();
  for (let id = 0; id < 1_000; id += 1) run(id);
  console.log(`${name}\t${((await heap()) - before).toFixed(1)}MiB`);
}
