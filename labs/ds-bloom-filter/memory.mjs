// UUID 문자열 100만 개(또는 인자로 준 개수)를 Set에 담았을 때와 틀릴 확률 1%인 필터에 담았을 때의 메모리.
import { randomUUID } from 'node:crypto';
import { createFilter } from './book-code.mjs';
import { bitsFor } from './theory.mjs';

const COUNT = Number(process.argv[2] ?? 1_000_000);
const settle = () => { for (let i = 0; i < 4; i += 1) globalThis.gc(); };
const used = () => { settle(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
const MIB = 1024 * 1024;

const measure = (label, build) => {
  const before = used();
  const kept = build();
  const bytes = used() - before;
  console.log(`${label}\t${(bytes / MIB).toFixed(2)}MiB\t하나에 ${(bytes / COUNT).toFixed(1)}바이트`);
  return kept;
};
// Buffer를 거쳐 ID마다 이어 붙이지 않은 문자열을 따로 만든다.
const newId = () => Buffer.from(randomUUID()).toString('latin1');
const set = measure('Set', () => {
  const ids = new Set();
  for (let i = 0; i < COUNT; i += 1) ids.add(newId());
  return ids;
});
const filter = measure('필터', () => {
  const made = createFilter(bitsFor(COUNT, 0.01), 7);
  for (let i = 0; i < COUNT; i += 1) made.add(`evt-${i}`);
  return made;
});
console.log(process.version, set.size, filter.bytes.length);
