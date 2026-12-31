// Redis와 같은 크기(레지스터 16,384개)의 HyperLogLog. 어림식은 Redis가 쓰는 Ertl의 식이다.
import { createHash } from 'node:crypto';

const P = 14;
export const REGISTERS = 1 << P;
export const DENSE_BYTES = (REGISTERS * 6) / 8;
const REST = 64 - P;

const place = (high, low) => {
  const restHigh = ((high << P) | (low >>> (32 - P))) >>> 0;
  const restLow = (low << P) >>> 0;
  const zeros = restHigh ? Math.clz32(restHigh) : 32 + Math.clz32(restLow);
  return [high >>> (32 - P), Math.min(zeros, REST) + 1];
};

export const createHll = () => new Uint8Array(REGISTERS);
// 64비트 해시를 위아래 32비트로 받는다
export const addHash = (hll, high, low) => {
  const [index, rank] = place(high, low);
  if (rank > hll[index]) hll[index] = rank;
};
export const add = (hll, id) => {
  const hash = createHash('sha1').update(id).digest();
  addHash(hll, hash.readUInt32BE(0), hash.readUInt32BE(4));
};
export const merge = (hlls) => {
  const out = createHll();
  for (const hll of hlls) hll.forEach((rank, i) => { if (rank > out[i]) out[i] = rank; });
  return out;
};

const sigma = (start) => {
  if (start === 1) return Infinity;
  let x = start;
  let y = 1;
  let z = x;
  let before;
  do { x *= x; before = z; z += x * y; y += y; } while (before !== z);
  return z;
};
const tau = (start) => {
  if (start === 0 || start === 1) return 0;
  let x = start;
  let y = 1;
  let z = 1 - x;
  let before;
  do { x = Math.sqrt(x); before = z; y *= 0.5; z -= (1 - x) ** 2 * y; } while (before !== z);
  return z / 3;
};
export const estimate = (hll) => {
  const count = new Array(REST + 2).fill(0);
  hll.forEach((rank) => { count[rank] += 1; });
  let z = REGISTERS * tau((REGISTERS - count[REST + 1]) / REGISTERS);
  for (let rank = REST; rank >= 1; rank -= 1) z = (z + count[rank]) * 0.5;
  z += REGISTERS * sigma(count[0] / REGISTERS);
  return Math.round((0.5 / Math.LN2) * REGISTERS * REGISTERS / z);
};
export const standardError = (registers) => 1.04 / Math.sqrt(registers);
