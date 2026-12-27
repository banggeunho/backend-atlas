// 손으로 따라가는 예: 해시 8비트, 앞의 2비트로 레지스터 4개 중 하나를 고르고 나머지 6비트의 앞쪽 0을 센다.
export const HASHES = {
  가: '00101101', 나: '01011010', 다: '10000110', 라: '01000101', 마: '11100010', 바: '00011001',
};
export const SERVERS = [['가', '나', '다', '라'], ['가', '다', '마', '바']];
export const place = (hash) => {
  const rest = hash.slice(2);
  const zeros = rest.includes('1') ? rest.indexOf('1') : rest.length;
  return { register: parseInt(hash.slice(0, 2), 2), zeros, rank: zeros + 1 };
};
export const summarize = (people) => people.reduce((registers, who) => {
  const { register, rank } = place(HASHES[who]);
  return registers.map((old, i) => (i === register ? Math.max(old, rank) : old));
}, [0, 0, 0, 0]);
export const mergeAll = (summaries) => summaries.reduce((a, b) => a.map((x, i) => Math.max(x, b[i])));

// Count-Min Sketch의 작은 예: 두 줄에 상품 번호를 4와 3으로 나눈 나머지 칸을 더한다.
export const SALES = { 11: 5, 15: 3, 24: 2 };
const WIDTHS = [4, 3];
export const countRows = (sales) => WIDTHS.map((width) => {
  const cells = Array(width).fill(0);
  for (const [id, sold] of Object.entries(sales)) cells[id % width] += sold;
  return cells;
});
export const smallest = (rows, id) => Math.min(...rows.map((cells, i) => cells[id % WIDTHS[i]]));

// 치우침을 없애는 상수. 정의한 적분을 칸 수마다 직접 계산한다.
export const correction = (registers, pieces = 200_000) => {
  let area = 0;
  for (let i = 0; i < pieces; i += 1) {
    const t = (i + 0.5) / pieces;
    const u = t / (1 - t);
    area += Math.log2((2 + u) / (1 + u)) ** registers / (1 - t) ** 2 / pieces;
  }
  return 1 / (registers * area);
};
// 칸의 값에서 사람 수까지 한 단계씩
export const guess = (registers) => {
  const people = registers.map((rank) => 2 ** rank);
  const mean = people.length / people.reduce((sum, n) => sum + 1 / n, 0);
  const total = mean * people.length;
  return { people, mean, total, answer: total * correction(people.length) };
};
