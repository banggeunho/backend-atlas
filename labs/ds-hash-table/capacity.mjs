// V8 14.6 ordered-hash-table의 규칙을 그대로 옮긴 계산. 칸 하나는 8바이트다(포인터 압축을 쓰지 않는 Node.js).
export const SLOT_BYTES = 8;
const FIRST_CAPACITY = 4;
const MAX_ARRAY_SLOTS = 128 * 1024 * 1024;
const HEADER_SLOTS = 3;
const KEYS_PER_BUCKET = 2;
const SLOTS_PER_ENTRY = 3; // 키, 값, 같은 버킷의 다음 자리

export const bytesOf = (capacity) =>
  (capacity / KEYS_PER_BUCKET + capacity * SLOTS_PER_ENTRY) * SLOT_BYTES;

export const capacityFor = (keys) => {
  let capacity = FIRST_CAPACITY;
  while (capacity < keys) capacity *= 2;
  return capacity;
};

export const nextCapacity = ({ live, deleted, capacity }) => {
  if (live + deleted < capacity) return capacity;
  return deleted >= capacity / 2 ? capacity : capacity * 2;
};

export const maxCapacity = () => {
  const limit = Math.floor((MAX_ARRAY_SLOTS - HEADER_SLOTS) / (1 + SLOTS_PER_ENTRY * KEYS_PER_BUCKET));
  return 2 ** Math.floor(Math.log2(limit));
};

// 표를 늘릴 때마다 들어 있던 키를 모두 옮긴다고 보고, 옮긴 횟수를 모두 더한다.
export const totalMoves = ({ keys, grow }) => {
  let capacity = FIRST_CAPACITY;
  let moves = 0;
  while (capacity < keys) {
    moves += capacity;
    capacity = grow(capacity);
  }
  return moves;
};
