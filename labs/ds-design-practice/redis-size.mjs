// Redis 8.0 소스의 구조체와, Redis가 묶어 쓰는 jemalloc의 할당 크기(8, 16, 24, 32, …)로 더한 어림.
// deps/Makefile이 --with-lg-quantum=3으로 빌드해 64바이트까지 8바이트 간격이다. size-classes.sh로 확인한다.
const POINTER = 8;
const DICT_ENTRY = 24;
const SET_ENTRY = 16;
const ROBJ = 16;
const SMALL_STRING = 2;
const NEXT_LEVEL = 0.25;

const smallClass = (bytes) => Math.ceil(bytes / 8) * 8;
const largeClass = (bytes) => {
  const step = 2 ** (Math.ceil(Math.log2(bytes)) - 3);
  return Math.ceil(bytes / step) * step;
};
export const allocated = (bytes) => (bytes <= 64 ? smallClass(bytes) : largeClass(bytes));

const buckets = (entries) => POINTER * 2 ** Math.ceil(Math.log2(entries));
const levels = Array.from({ length: 32 }, (_, i) => i + 1);
const nodeBytes = levels.reduce(
  (sum, level) => sum + NEXT_LEVEL ** (level - 1) * (1 - NEXT_LEVEL) * allocated(24 + 16 * level), 0);

const stringBytes = (length) => allocated(length + SMALL_STRING);

export const sortedSetBytes = (members, idLength) =>
  members * (DICT_ENTRY + nodeBytes + stringBytes(idLength)) + buckets(members);

// 키마다 덧붙는 몫: 키 문자열, 값의 머리, 키 표와 만료 표의 항목과 버킷
export const keyOverhead = (keys, nameLength) =>
  keys * (stringBytes(nameLength) + ROBJ + 2 * DICT_ENTRY) + 2 * buckets(keys);

const INTSET_LIMIT = 512;
export const NUMBER = { wide: { bytes: 8, digits: 19 }, small: { bytes: 4, digits: 7 } };
// 값이 없는 집합은 빈 버킷의 첫 원소를 항목 없이 바로 넣는다(dict.c의 dictInsertAtPosition).
const chained = (members) => {
  const slots = buckets(members) / POINTER;
  return members - slots * (1 - Math.exp(-members / slots));
};
const hashSetBytes = (members, digits) =>
  members * stringBytes(digits) + chained(members) * SET_ENTRY + buckets(members);
export const numberSetBytes = (members, { bytes, digits }) =>
  (members <= INTSET_LIMIT ? allocated(8 + bytes * members) : hashSetBytes(members, digits));
