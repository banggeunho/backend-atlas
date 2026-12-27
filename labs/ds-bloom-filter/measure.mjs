import { createFilter } from './book-code.mjs';
import { bitsFor, falseRate, hashCount } from './theory.mjs';

const ones = (bytes) => {
  let total = 0;
  for (const byte of bytes) for (let b = byte; b; b &= b - 1) total += 1;
  return total;
};

const countHits = (filter, name, asks) => {
  let hits = 0;
  for (let i = 0; i < asks; i += 1) hits += filter.maybeHas(`${name}-${i}`) ? 1 : 0;
  return hits;
};

// 정한 개수의 1배, 2배, 4배를 넣으며 넣지 않은 ID에 "있다"고 답한 비율을 센다.
export const overfill = ({ capacity, rate, loads, asks, seed }) => {
  const bits = bitsFor(capacity, rate);
  const k = hashCount(rate);
  const filter = createFilter(bits, k);
  let added = 0;
  return loads.map((load) => {
    for (; added < capacity * load; added += 1) filter.add(`${seed}-done-${added}`);
    return {
      load,
      missed: added - countHits(filter, `${seed}-done`, added),
      on: ones(filter.bytes) / bits,
      wrong: countHits(filter, `${seed}-new`, asks) / asks,
      theory: falseRate(bits, k, added),
    };
  });
};

const POLICIES = {
  // 필터의 답만 믿는다
  drop: { isDuplicate: (maybe) => maybe, lookups: () => 0 },
  // "있다"일 때만 처리 기록을 본다
  check: { isDuplicate: (maybe, inRecord) => maybe && inRecord, lookups: (maybe) => (maybe ? 1 : 0) },
  // 필터 없이 늘 처리 기록을 본다
  record: { isDuplicate: (maybe, inRecord) => inRecord, lookups: () => 1 },
};

// 잃었는지 판정하려고 기록은 늘 들여다본다. lookups는 그 방법을 실제로 쓸 때 필요한 조회만 센다.
// 이미 처리한 이벤트로 채운 뒤, 새 이벤트와 다시 온 이벤트를 섞어 보낸다.
export const replay = ({ done, fresh, repeats, rate, seed, policy }) => {
  const capacity = done + fresh;
  const filter = createFilter(bitsFor(capacity, rate), hashCount(rate));
  const record = new Set();
  const save = (id) => { filter.add(id); record.add(id); };
  for (let i = 0; i < done; i += 1) save(`${seed}-done-${i}`);
  const result = { lost: 0, twice: 0, lookups: 0 };
  const receive = (id) => {
    const maybe = filter.maybeHas(id);
    const inRecord = record.has(id);
    result.lookups += POLICIES[policy].lookups(maybe);
    const duplicate = POLICIES[policy].isDuplicate(maybe, inRecord);
    if (duplicate && !inRecord) result.lost += 1;
    if (!duplicate && inRecord) result.twice += 1;
    if (!duplicate) save(id);
  };
  const every = Math.floor(fresh / repeats);
  for (let i = 0; i < fresh; i += 1) {
    receive(`${seed}-new-${i}`);
    if (i % every === 0) receive(`${seed}-done-${i}`);
  }
  return result;
};
