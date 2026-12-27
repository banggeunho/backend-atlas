// 본문에서 손으로 따라가는 작은 예
export const HASHES = [7, 14, 23, 31, 42, 56, 68, 73, 85, 94];
export const FOUR = { A: [20], B: [45], C: [70], D: [95] };
export const FIVE = { ...FOUR, E: [90] };
export const UNEVEN = { A: [8], B: [15], C: [60], D: [95] };
export const THREE = { A: [8, 34, 71], B: [15, 52, 88], C: [23, 60, 79], D: [3, 43, 95] };
export const THREE_PLUS = { ...THREE, E: [20, 40, 84] };

const sorted = (ring) => Object.entries(ring).flatMap(([name, spots]) => spots.map((at) => ({ at, name }))).sort((a, b) => a.at - b.at);
export const ownerOn = (ring) => {
  const spots = sorted(ring);
  return (hash) => (spots.find((s) => s.at >= hash) ?? spots[0]).name;
};
export const arcsOf = (ring) => {
  const owner = ownerOn(ring);
  const arcs = {};
  for (let h = 0; h < 100; h += 1) arcs[owner(h)] = (arcs[owner(h)] ?? 0) + 1;
  return arcs;
};
export const heldBy = (owner) => {
  const held = {};
  for (const hash of HASHES) (held[owner(hash)] ??= []).push(hash);
  return held;
};
export const slotOwner = (table) => (hash) => Object.entries(table).find(([, slots]) => slots.includes(hash % 20))[0];

// 초당 10,000건, 옮기기 전 히트율 90%
export const dbReads = (moved) => 10_000 * (1 - 0.9 * (1 - moved));
export const modMoved = (from, to) => {
  const cycle = from * to;
  const kept = Array.from({ length: cycle }, (_, h) => h).filter((h) => h % from === h % to).length;
  return 1 - kept / cycle;
};
