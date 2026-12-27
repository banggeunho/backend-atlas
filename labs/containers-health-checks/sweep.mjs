// 가상 시간으로 확인 시점(시드)을 바꿔 가며 돌린다.
import { virtualClock } from './clock.mjs';
import { METHODS, simulate } from './scenario.mjs';

const SEEDS = Number(process.env.SEEDS ?? 200);
const range = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return `${s[0]}/${s[s.length >> 1]}/${s.at(-1)}`;
};
const extra = JSON.parse(process.env.OPTS ?? '{}');
const run = async (over) => {
  const all = [];
  for (let seed = 1; seed <= SEEDS; seed += 1)
    all.push(await simulate({ clock: virtualClock(), seed, ...over, ...extra }));
  return all;
};
console.log(`시드 ${SEEDS}개, 최소/중앙/최대`, JSON.stringify(extra));
for (const slowFor of [10_000, 180_000]) {
  console.log(`\nDB가 ${slowFor / 1000}초 느려짐\n방법\t띄움\t멈춤\t원래 태스크 멈춤\t마지막 변화(초)\t돌아온 뒤 느린 요청(%)\t끝까지 되풀이`);
  for (const [name, over] of Object.entries(METHODS)) {
    const all = await run({ ...over, slowFor });
    console.log([name, range(all.map((r) => r.started)), range(all.map((r) => r.stopped)), range(all.map((r) => r.originals)),
      range(all.map((r) => Math.round(r.lastChange ?? 0))), range(all.map((r) => Math.round((1000 * r.slowAfter) / r.after) / 10)),
      all.filter((r) => r.lastChange > 500).length].join('\t'));
  }
}
