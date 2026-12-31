// Redis 8.0의 HyperLogLog가 방문자 수에 따라 차지하는 크기. 해시가 고르다고 본다.
import { REGISTERS, DENSE_BYTES } from '../ds-approximate-counting/hll.mjs';
import { allocated } from './redis-size.mjs';

const HEADER = 16;
export const SPARSE_MAX = 3000;
const MAX_VALUE = 32;
const SAME_RUN = 4;
const SHORT_ZEROS = 64;
const GROW_LIMIT = 300;
const STRING_EXTRA = 6;

const values = Array.from({ length: MAX_VALUE }, (_, i) => i + 1);
const valueShare = (load, value) => Math.exp(-load / 2 ** value) - Math.exp(-load / 2 ** (value - 1));

// 같은 값은 네 칸까지 1바이트, 빈칸은 64칸까지 1바이트이고 그보다 길면 2바이트다.
export const sparseBytes = (visitors) => {
  const load = visitors / REGISTERS;
  const empty = Math.exp(-load);
  const filled = values
    .map((value) => valueShare(load, value))
    .reduce((sum, share) => sum + (share * (1 - share)) / (1 - share ** SAME_RUN), 0);
  const gaps = empty * (1 - empty) * (1 + empty ** SHORT_ZEROS);
  return HEADER + Math.max(2, REGISTERS * (filled + gaps));
};

const nextRoom = (room) => Math.min(SPARSE_MAX, room + 1 + Math.min(room + 1, GROW_LIMIT));
export const rooms = [HEADER + 2];
while (rooms.at(-1) < SPARSE_MAX) rooms.push(nextRoom(rooms.at(-1)));

export const isDense = (visitors) => sparseBytes(visitors) > SPARSE_MAX;
export const denseStored = allocated(HEADER + DENSE_BYTES + STRING_EXTRA);
// 떼어 받는 크기는 방문자가 늘면서 몇 번만 커진다. 커지는 방문자 수를 한 번만 구해 둔다.
const firstOver = (bytes, low = 0, high = 10_000) => {
  if (high - low < 1e-6) return high;
  const mid = (low + high) / 2;
  return sparseBytes(mid) > bytes ? firstOver(bytes, low, mid) : firstOver(bytes, mid, high);
};
const steps = rooms.map((room) => ({
  until: firstOver(room === SPARSE_MAX ? SPARSE_MAX : room - 3),
  bytes: allocated(room + STRING_EXTRA),
}));
export const hllStored = (visitors) => steps.find(({ until }) => visitors < until)?.bytes ?? denseStored;

const search = (low, high) => {
  if (high - low <= 1) return high;
  const mid = (low + high) >> 1;
  return isDense(mid) ? search(low, mid) : search(mid, high);
};
export const denseFrom = search(1, 10_000);

// 해시가 고르다고 볼 때, 방문자가 어떻게 나뉘어도 이보다 작다: 키마다 드는 바탕 + 한 명의 가장 큰 몫
export const BASE = hllStored(0.001);
export const steepest = Math.max(
  ...Array.from({ length: denseFrom }, (_, i) => (hllStored(i + 1) - BASE) / (i + 1)));
export const hllCeiling = (keys, visitors) => keys * BASE + visitors * steepest;
