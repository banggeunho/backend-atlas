// 원고의 두 실험 표에 쓰는 값. 난수 시드 세 개의 평균이다.
import { Leveled, Tiered, run } from './model.mjs';

const SEEDS = [1, 2, 3];
const WARM = 500;
const TICKS = 900;
const FAST = 12_000;
const FIELDS = ['amplification', 'l0', 'l0Max', 'hit', 'miss', 'space', 'waited'];

const average = (results) => Object.fromEntries(FIELDS.map((k) => [k, results.reduce((sum, r) => sum + r[k], 0) / results.length]));

export const styles = () => ({
  leveled: average(SEEDS.map((seed) => run({ store: new Leveled(), ticks: TICKS, warm: WARM, speed: () => FAST, seed }))),
  tiered: average(SEEDS.map((seed) => run({ store: new Tiered(), ticks: TICKS, warm: WARM, speed: () => FAST, seed }))),
});

// 앞의 500칸은 병합이 따라가게 두고, 그 뒤부터 속도를 낮춘다.
export const slowed = (speed) => {
  const results = SEEDS.map((seed) => run({ store: new Leveled(), ticks: TICKS, warm: WARM, every: 1, samples: 40, speed: (tick) => (tick < WARM ? FAST : speed), seed }));
  return { ...average(results), l0Max: Math.max(...results.map((r) => r.l0Max)), l0Maxes: results.map((r) => r.l0Max) };
};

if (process.argv[1] === import.meta.filename) {
  console.log(styles());
  for (const speed of [12_000, 6_000, 4_000, 3_000]) console.log(speed, slowed(speed));
}
