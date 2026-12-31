// 결과를 섞어 돌려주는 채널과, 이름을 줄여 저장하는 채널의 흉내.
import { pickOne, seeded } from '../collect-common/random.mjs';

const shuffled = (random, list) => list.map((item) => ({ item, key: random() })).sort((a, b) => a.key - b.key).map(({ item }) => item);

// 100개씩 받아 줄 번호와 결과를 섞어 돌려준다. 5%쯤을 거절한다.
export const batches = () => {
  const random = seeded(14);
  return Array.from({ length: 30 }, (_, batch) => {
    const lines = Array.from({ length: 100 }, (_, line) => ({ line, item: batch * 100 + line, ok: random() >= 0.05 }));
    return { lines, results: shuffled(random, lines).map(({ line, ok }) => ({ line, ok })) };
  });
};
export const READERS = {
  status: ({ lines }) => lines,
  position: ({ lines, results }) => lines.filter((_, i) => results[i].ok),
  lineId: ({ lines, results }) => results.filter(({ ok }) => ok).map(({ line }) => lines[line]),
};
export const settle = (reader) => {
  const done = batches().flatMap(READERS[reader]);
  return { done: done.length, rejected: done.filter(({ ok }) => !ok).length };
};

// 이레 동안 밤마다 견준다. 앞의 150개는 가격이 다르고, 그 가운데 30개는 채널에서 잠겨 있다.
const [COUNT, WRONG, LOCKED, NIGHTS] = [10_000, 150, 30, 7];
export const compare = (way, { whyOf, asStored }) => {
  const random = seeded(4);
  const rows = Array.from({ length: COUNT }, (_, id) => ({ id, want: { name: `상품 ${id} `.padEnd(random() < 0.4 ? 26 : 16, '가나다라'), price: 10_000 + pickOne(random, 1000) }, wantNo: 2, doneNo: 2, heldNo: 0, busyUntil: 0, doneAt: 0, tries: 0 }));
  const seen = rows.map(({ id, want }) => (id < WRONG ? { ...asStored(want), price: want.price + 500 } : asStored(want)));
  const plain = (row, value) => (row.want.name === value.name && row.want.price === value.price ? 'same' : 'resend');
  const decide = { plain, rules: (row, value) => whyOf({ ...row, tries: 0 }, value, Infinity), limited: (row, value) => whyOf(row, value, Infinity) }[way];
  const nights = [];
  const person = new Set();
  for (let night = 0; night < NIGHTS; night += 1) {
    let sent = 0;
    for (const row of rows) {
      const why = decide(row, seen[row.id]);
      if (why === 'person') person.add(row.id);
      if (why !== 'resend') continue;
      sent += 1;
      row.tries += 1;
      if (row.id >= LOCKED) seen[row.id] = asStored(row.want);
    }
    nights.push(sent);
  }
  return { first: nights[0], all: nights.reduce((sum, n) => sum + n, 0), person: person.size };
};
