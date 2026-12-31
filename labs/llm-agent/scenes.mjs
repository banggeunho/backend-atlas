import { mean, pickOne, seeded } from '../cap-common/random.mjs';

// 일 1,000개. 80%는 5~25걸음에 끝나고, 20%는 어느 걸음에서 같은 조회를 되풀이한다.
export function jobs() {
  const random = seeded(13);
  return Array.from({ length: 1000 }, () => {
    const need = 5 + pickOne(random, 21);
    const stuckAt = random() < 0.2 ? 1 + pickOne(random, need) : null;
    return { need, stuckAt };
  });
}

export function walk({ need, stuckAt }, { most = 200, same = Infinity }) {
  let repeated = 0;
  for (let step = 1; step <= most; step += 1) {
    if (stuckAt !== null && step >= stuckAt) {
      repeated += 1;
      if (repeated >= same) return { done: false, steps: step };
      continue;
    }
    if (step === need) return { done: true, steps: step };
  }
  return { done: false, steps: most };
}

const RULES = {
  '한도 200걸음': { most: 200 },
  '한도 15걸음': { most: 15 },
  '한도 30걸음': { most: 30 },
  '한도 30걸음, 같은 조회 세 번': { most: 30, same: 3 },
};

// 표 1. 멈추는 규칙과 끝낸 일, 막힌 일에 쓴 걸음.
export function T1() {
  const all = jobs();
  return Object.entries(RULES).map(([name, rule]) => {
    const good = all.filter((job) => job.stuckAt === null).map((job) => walk(job, rule));
    const stuck = all.filter((job) => job.stuckAt !== null).map((job) => walk(job, rule));
    return [name, `${Math.round((good.filter((one) => one.done).length / good.length) * 100)}%`, `${mean(stuck.map((one) => one.steps)).toFixed(0)}걸음`];
  });
}

export function stepsTaken(length, fail, keep) {
  const random = seeded(29);
  return mean(Array.from({ length: 4000 }, () => {
    let done = 0;
    let taken = 0;
    while (done < length) {
      taken += 1;
      if (random() < fail) { if (!keep) done = 0; } else done += 1;
    }
    return taken;
  }));
}

// 표 2. 걸음마다 5%로 꺼질 때, 끝까지 가는 데 든 걸음.
export function T2() {
  return [10, 30, 50].map((length) => [`${length}걸음`, `${stepsTaken(length, 0.05, false).toFixed(0)}걸음`, `${stepsTaken(length, 0.05, true).toFixed(0)}걸음`]);
}
