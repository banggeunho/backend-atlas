import { virtualClock } from '../containers-health-checks/clock.mjs';
import { METHODS, simulate } from './model.mjs';

const SEEDS = Number(process.env.SEEDS ?? 50);
const extra = JSON.parse(process.env.OPTS ?? '{}');
const range = (list) => { const s = [...list].sort((a, b) => a - b); return `${s[0]}/${s[s.length >> 1]}/${s.at(-1)}`; };
console.log(`시드 ${SEEDS}개, 최소/중앙/최대`, JSON.stringify(extra));
console.log('방법\t배포(초)\t받는 태스크 최소\t살아 있는 태스크 최대\t연결 최대\t거절\t실패\t느린 요청\tp95\tp99\t요청\t다시 뜸\t끝나지 않음');
for (const [name, over] of Object.entries(METHODS)) {
  const all = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const { samples, requests, ...summary } = await simulate({ clock: virtualClock(), seed, ...over, ...extra });
    all.push(summary);
  }
  const of = (f) => range(all.map(f));
  console.log([name, of((r) => Math.round(r.seconds ?? -1)), of((r) => r.minServing), of((r) => r.maxAlive), of((r) => r.peak), of((r) => r.refused),
    of((r) => r.failed), of((r) => r.slow), of((r) => Math.round(r.p95)), of((r) => Math.round(r.p99)), of((r) => r.total), of((r) => r.restarts), all.filter((r) => r.seconds === null).length].join('\t'));
}
