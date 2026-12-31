// 같은 서버를 두 방식으로 시험한다. 서버는 60초 가운데 한 번 5초 동안 멈춘다.
import { exponential, percentile, seeded } from '../cap-common/random.mjs';
import { run } from '../cap-common/queue.mjs';

const UNTIL = 60;
const PAUSE_AT = 20;
// 하던 일은 멈춤이 끝난 뒤 남은 만큼 이어서 하고, 멈춘 동안 온 일은 그때 시작한다
const finish = (at, work, pause) => {
  if (at + work <= PAUSE_AT || at >= PAUSE_AT + pause) return at + work;
  return Math.max(at, PAUSE_AT) === at ? PAUSE_AT + pause + work : at + work + pause;
};
const server = (random, { pause = 5 } = {}) => [{
  count: 8,
  work: (at) => finish(at, exponential(random, 0.02), pause) - at,
}];
const summary = (totals, count = totals.length) => ({
  count, p50: percentile(totals, 50) * 1000, p99: percentile(totals, 99) * 1000, slow: totals.filter((one) => one > 1).length,
});
// 멈추기 전, 멈춘 5초, 그 뒤에 온 요청으로 나눠 센다
const summed = (done) => {
  const part = (from, to) => done.filter(({ arrive }) => arrive >= from && arrive < to);
  const spans = [[0, PAUSE_AT], [PAUSE_AT, PAUSE_AT + 5], [PAUSE_AT + 5, UNTIL]].map(([from, to]) => part(from, to));
  return {
    ...summary(done.map((one) => one.total)),
    came: spans.map((list) => list.length), late: spans.map((list) => list.filter(({ total }) => total > 1).length),
    paused: [Math.min, Math.max].map((pick) => pick(...spans[1].map(({ total }) => total))),
  };
};

// 답을 받아야 다음을 보내는 손님 users명. 모두 합쳐 1초에 rate건쯤 보내도록 쉰다
export const closed = ({ users = 20, rate = 100, pause = 5 } = {}) => {
  const random = seeded(4);
  const { done } = run(server(random, { pause }), { users, think: () => users / rate, until: UNTIL });
  return summed(done.filter((one) => one.arrive < UNTIL)); // 60초 안에 보낸 것만 센다
};
// 답과 관계없이 정한 때에 보낸다
export const open = ({ rate = 100, pause = 5 } = {}) => {
  const random = seeded(4);
  const times = Array.from({ length: rate * UNTIL }, (_, i) => i / rate);
  const { done } = run(server(random, { pause }), { times });
  return summed(done);
};

// 손님마다 보낼 때를 미리 정해 두지만, 앞의 답이 와야 보낼 수 있다. 정한 때와 보낸 때를 함께 적는다
export const scheduled = ({ users = 20, rate = 100, pause = 5 } = {}) => {
  const random = seeded(4);
  const every = users / rate;
  const free = Array(users).fill(0);
  const calls = [];
  const plan = Array.from({ length: rate * UNTIL }, (_, i) => ({ user: i % users, plan: Math.floor(i / users) * every + (i % users) / rate }));
  const workers = Array(8).fill(0);
  // 보낼 수 있는 때가 가장 이른 요청부터 처리한다
  while (plan.length) {
    let [pick, sent] = [0, Infinity];
    for (let i = 0; i < Math.min(plan.length, users * 30); i += 1) {
      const at = Math.max(plan[i].plan, free[plan[i].user]);
      if (at < sent) [pick, sent] = [i, at];
      if (plan[i].plan > sent) break;
    }
    const [{ user, plan: planned }] = plan.splice(pick, 1);
    const worker = workers.indexOf(Math.min(...workers));
    const start = Math.max(sent, workers[worker]);
    const end = finish(start, exponential(random, 0.02), pause);
    workers[worker] = end;
    free[user] = end;
    calls.push({ plan: planned, sent, end });
  }
  return calls;
};
export const summarize = (seconds) => summary(seconds);
