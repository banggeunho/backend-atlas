// 메모리를 한 종류만 계속 늘린다. 8MiB마다 부모에게 알린다. 사용: node grow.mjs <종류> <MiB>
import { appendFileSync, openSync, readSync } from 'node:fs';
import { DATA } from './datafile.mjs';
import { MIB, dropProtection } from './evidence.mjs';

const STEP = 8;
const kept = [];

const GROW = {
  // 객체는 V8의 힙에 들어간다.
  objects: () => kept.push(Array.from({ length: STEP * 8 }, () => new Array(MIB / 64).fill(1.5))),
  // 내용을 채운 Buffer는 힙 밖의 익명 메모리에 들어간다.
  buffers: () => kept.push(Buffer.alloc(STEP * MIB, 1)),
  // 0으로 채운 Buffer는 쓰기 전까지 주소만 받는다.
  reserved: () => kept.push(Buffer.alloc(STEP * MIB)),
  tmpfs: () => appendFileSync('/dev/shm/grow', chunk),
  file: () => readSync(file, chunk),
};

const [kind, size] = [process.argv[2], Number(process.argv[3])];
if (!Object.hasOwn(GROW, kind) || !(size > 0 && Number.isInteger(size / STEP))) {
  throw new Error('사용: node grow.mjs <종류> <8의 배수 MiB>');
}
dropProtection();
const chunk = ['tmpfs', 'file'].includes(kind) ? Buffer.alloc(STEP * MIB, 1) : undefined;
const file = kind === 'file' ? openSync(DATA) : undefined;

const report = (grown) => new Promise((done) => {
  if (!process.send) return done(); // codes.sh처럼 혼자 실행할 때
  const { heapUsed, external } = process.memoryUsage();
  process.once('message', done); // 부모가 값을 읽을 때까지 기다린다
  process.send({ grown, heapUsed, external });
});

for (let grown = STEP; grown <= size; grown += STEP) {
  GROW[kind]();
  await report(grown);
}
process.disconnect?.();
