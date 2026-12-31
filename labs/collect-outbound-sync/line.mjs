// 1초에 다섯 번 받는 채널에 보내는 줄을 계산으로 흉내 낸다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const [COUNT, PER_SECOND, HOUR] = [100_000, 5, 3600];
const [SOLD_OUT, PRICE, TEXT] = [1, 2, 4];
const makeEvents = () => {
  const random = seeded(13);
  const id = () => pickOne(random, COUNT);
  const text = Array.from({ length: COUNT }, (_, i) => i).sort(() => random() - 0.5).slice(0, 50_000).map((item) => ({ at: 0, item, rank: TEXT }));
  const price = Array.from({ length: 400 }, id).flatMap((item) => Array.from({ length: 5 }, () => ({ at: random() * HOUR, item, rank: PRICE })));
  const soldOut = Array.from({ length: 60 }, () => ({ at: random() * HOUR, item: id(), rank: SOLD_OUT }));
  return [...text, ...price, ...soldOut].sort((a, b) => a.at - b.at);
};
// lines: 급한 순서마다의 줄. merge면 상품마다 한 줄만 둔다.
export const play = ({ merge, urgentFirst }) => {
  const lines = new Map([SOLD_OUT, PRICE, TEXT].map((rank) => [rank, []]));
  const heads = new Map([...lines.keys()].map((rank) => [rank, 0]));
  const waiting = new Map();
  const add = (event) => {
    const known = merge ? waiting.get(event.item) : undefined;
    const moved = known && urgentFirst && event.rank < known.rank;
    const row = known ?? { rank: event.rank, soldOut: [], sent: false };
    if (event.rank === SOLD_OUT) row.soldOut.push(event.at);
    if (moved) row.rank = event.rank;
    if (known && !moved) return;
    row.item = event.item;
    waiting.set(event.item, row);
    lines.get(urgentFirst ? row.rank : TEXT).push({ row, rank: row.rank });
  };
  const next = (rank) => {
    const line = lines.get(rank);
    while (heads.get(rank) < line.length) {
      const { row, rank: queued } = line[heads.get(rank)];
      heads.set(rank, heads.get(rank) + 1);
      if (!row.sent && (!urgentFirst || queued === row.rank)) return row;
    }
    return null;
  };
  const events = makeEvents();
  let [sent, slowest, used] = [0, 0, 0];
  for (let tick = 1; used < events.length || sent < used; tick += 1) {
    const now = tick / PER_SECOND;
    while (used < events.length && events[used].at <= now) { add(events[used]); used += 1; }
    const order = tick % 5 === 0 ? [TEXT, PRICE, SOLD_OUT] : [SOLD_OUT, PRICE, TEXT];
    const row = order.reduce((found, rank) => found ?? next(rank), null);
    if (!row) { if (used === events.length) break; continue; }
    row.sent = true;
    if (waiting.get(row.item) === row) waiting.delete(row.item);
    sent += 1;
    slowest = Math.max(slowest, ...row.soldOut.map((at) => now - at));
  }
  return { sent, slowest };
};
