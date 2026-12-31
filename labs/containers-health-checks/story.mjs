// 사용: node story.mjs <시드> [방법] : 한 번의 흐름을 초 단위로 본다.
import { virtualClock } from './clock.mjs';
import { METHODS, simulate } from './scenario.mjs';

const [seed = '1', name = 'DB까지, 5초마다'] = process.argv.slice(2);
const r = await simulate({ clock: virtualClock(), seed: Number(seed), ...METHODS[name] });
let before = '';
for (const s of r.samples) {
  const now = `시작 중 ${s.starting}, 정상 ${s.healthy}, 비정상 ${s.unhealthy}, 첫 판정 대기 ${s.initial}, 멈추는 중 ${s.stopping}`;
  if (now !== before) console.log(`${s.at / 1000}초\t${now}`);
  before = now;
}
console.log(r.started, r.stopped, r.originals, r.lastChange, r.slowDuring, r.slowAfter, r.after);
