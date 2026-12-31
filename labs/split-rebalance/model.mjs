// 샤드를 늘리거나 칸을 옮길 때 옮겨지는 행과 남는 쏠림을 센다.
import { seeded } from '../cap-common/random.mjs';
import { hash } from '../split-common/hash.mjs';

export const [SLOTS, SHARDS] = [1024, 8];
const [ORDERS, MEMBERS] = [200_000, 50_000];
const known = new Map();
export const slotOf = (member) => {
  if (!known.has(member)) known.set(member, hash(member) % SLOTS);
  return known.get(member);
};
export const startMap = () => Array.from({ length: SLOTS }, (_, slot) => slot % SHARDS);

// 도매 회원 셋이 주문의 5%, 4%, 3%를 내고, 앞의 둘은 하필 같은 샤드에 있다.
const wholesale = () => {
  const from = (start, want) => { for (let id = start; ; id += 1) if (want(slotOf(id) % SHARDS)) return id; };
  const first = from(900_001, () => true);
  const home = slotOf(first) % SHARDS;
  return [[first, 0.05], [from(first + 1, (shard) => shard === home), 0.04], [from(950_001, (shard) => shard !== home), 0.03]];
};
export const WHOLESALE = wholesale();
export const makeMembers = (seed = 3) => {
  const random = seeded(seed);
  return Array.from({ length: ORDERS }, () => {
    let dice = random();
    for (const [id, part] of WHOLESALE) { if (dice < part) return id; dice -= part; }
    return 1 + Math.floor(random() * MEMBERS);
  });
};

const loads = (members, shardOf, shards) => members.reduce((sum, member) => { sum[shardOf(member)] += 1; return sum; }, Array(shards).fill(0));
const judge = (members, before, after, shards) => {
  const load = loads(members, after, shards);
  return { moved: members.filter((member) => before(member) !== after(member)).length / members.length, hottest: Math.max(...load) / (members.length / shards) };
};
export const byRemainder = (members) => judge(members, (m) => hash(m) % SHARDS, (m) => hash(m) % (SHARDS + 1), SHARDS + 1);

// 새 샤드가 모두에게서 똑같은 수의 칸을 받는다.
export const oneMore = (map) => {
  const next = [...map];
  const each = Math.floor(SLOTS / (SHARDS + 1) / SHARDS);
  for (let shard = 0; shard < SHARDS; shard += 1) next.flatMap((owner, slot) => (owner === shard ? [slot] : [])).slice(0, each).forEach((slot) => { next[slot] = SHARDS; });
  return next;
};
export const bySlots = (members) => { const map = startMap(); const next = oneMore(map); return judge(members, (m) => map[slotOf(m)], (m) => next[slotOf(m)], SHARDS + 1); };
export const slotLoads = (members) => loads(members, slotOf, SLOTS);
export const moveSlots = (members, plan) => {
  const [map, next] = [startMap(), startMap()];
  plan(slotLoads(members), map).forEach(({ slot, to }) => { next[slot] = to; });
  return judge(members, (m) => map[slotOf(m)], (m) => next[slotOf(m)], SHARDS);
};
export const nothing = (members) => moveSlots(members, () => []);
