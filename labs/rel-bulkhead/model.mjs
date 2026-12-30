// 주문 서버 한 대의 자리를 결제와 추천이 나눠 쓰는 모형. 시각의 단위는 초다.
import { arrivals, exponential, seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

const END = 300;
// 추천은 1분부터 4분까지 느려진다.
const WORK = {
  pay: { rate: 40, time: () => 0.2 },
  recommend: { rate: 100, time: (now) => (now >= 60 && now < 240 ? 2 : 0.05) },
};

// enter(kind)가 자리를 주면 일하고, null이면 바로 거절한다. shared면 자리가 날 때까지 줄을 선다.
// cut은 추천을 기다리는 시간의 한도다.
const play = (makeGate, cut = Infinity) => {
  const clock = makeClock();
  const gate = makeGate();
  const random = seeded(12);
  const seen = { pay: [], recommend: [] };
  const finish = (job, ok) => seen[job.kind].push({ ok, took: clock.now() - job.at, at: job.at });
  const begin = (job) => {
    const [work, most] = [exponential(random, WORK[job.kind].time(clock.now())), job.kind === 'recommend' ? cut : Infinity];
    clock.after(Math.min(work, most), () => end(job, work <= most));
  };
  const end = (job, answered) => {
    finish(job, answered && clock.now() - job.at <= 3);
    const next = gate.leave(job);
    if (next) begin(next);
  };
  const come = (kind) => {
    const job = { kind, at: clock.now() };
    const answer = gate.enter(job);
    if (answer === 'go') begin(job);
    if (answer === 'no') finish(job, false);
  };
  Object.entries(WORK).forEach(([kind, { rate }], i) => arrivals(seeded(30 + i), rate, END).forEach((when) => clock.at(when, () => come(kind))));
  clock.run();
  return Object.fromEntries(Object.entries(seen).map(([kind, list]) => {
    const rate = (some) => some.filter(({ ok }) => ok).length / some.length;
    return [kind, { calm: rate(list.filter(({ at }) => at < 60)), slow: rate(list.filter(({ at }) => at >= 60 && at < 240)) }];
  }));
};

export const SEATS = 100;
// 온 차례로 자리를 쓰고, 없으면 기다린다.
const shared = () => {
  const line = [];
  let used = 0;
  return {
    enter: (job) => {
      if (used < SEATS) { used += 1; return 'go'; }
      line.push(job);
      return 'wait';
    },
    leave: () => {
      if (line.length) return line.shift();
      used -= 1;
      return null;
    },
  };
};
// 원고의 한도를 기능마다 둔다. 넘으면 바로 거절한다.
const limited = (makeLimit, limits) => () => {
  const gates = Object.fromEntries(Object.entries(limits).map(([kind, most]) => [kind, makeLimit(most)]));
  return {
    enter: ({ kind }) => (gates[kind].enter() ? 'go' : 'no'),
    leave: ({ kind }) => { gates[kind].leave(); return null; },
  };
};
export const together = (cut) => play(shared, cut);
export const apart = (makeLimit, limits) => play(limited(makeLimit, limits));
