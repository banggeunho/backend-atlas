// 차단기를 두고 상대를 부르는 모형. 시각의 단위는 초다.
import { arrivals, mean, seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

// 오류가 10%인 멀쩡한 상대를 하루 10만 번 부르며 잘못 막은 횟수와, 모두 고장 났을 때 알아채는 데 든 호출을 센다.
export const judge = (makeBreaker, size) => {
  const random = seeded(size);
  let clock = 0;
  const options = { size, limit: 0.5, rest: 10, trials: Math.min(3, size), now: () => clock };
  const breaker = makeBreaker(options);
  let [wrong, open] = [0, false];
  for (let i = 0; i < 100_000; i += 1) {
    clock += 0.864;
    const ticket = breaker.enter();
    if (ticket === null && !open) wrong += 1;
    open = ticket === null;
    if (ticket !== null) breaker.leave(ticket, random() >= 0.1);
  }
  const fresh = makeBreaker(options);
  for (let i = 0; i < size; i += 1) fresh.leave(fresh.enter(), true);
  let calls = 0;
  for (let ticket = fresh.enter(); ticket !== null; ticket = fresh.enter()) { calls += 1; fresh.leave(ticket, false); }
  return { wrong, calls };
};

const [RATE, END, DOWN, FAST, LIMIT] = [50, 1200, 300, 0.05, 1];
// 20분 가운데 10분 동안 상대가 답하지 않는다. 기다림은 1초에서 끊는다.
const once = (makeBreaker, rest, up) => {
  const clock = makeClock();
  const breaker = rest ? makeBreaker({ size: 20, limit: 0.5, rest, trials: 3, now: clock.now }) : { enter: () => 0, leave: () => {} };
  const seen = { waited: 0, refusedAfter: 0 };
  const call = () => {
    const ticket = breaker.enter();
    if (ticket === null) { if (clock.now() >= up) seen.refusedAfter += 1; return; }
    const down = clock.now() >= DOWN && clock.now() < up;
    clock.after(down ? LIMIT : FAST, () => {
      if (down) seen.waited += 1;
      breaker.leave(ticket, !down);
    });
  };
  arrivals(seeded(8), RATE, END).forEach((when) => clock.at(when, call));
  clock.run();
  return seen;
};
// 돌아온 때가 쉬는 주기의 어디냐에 따라 달라지므로 열 가지 때를 평균 낸다.
export const outage = (makeBreaker, rest) => {
  const runs = Array.from({ length: 10 }, (_, i) => once(makeBreaker, rest, 900 + i * (rest || 10) / 10));
  return { waited: mean(runs.map((one) => one.waited)), refusedAfter: mean(runs.map((one) => one.refusedAfter)) };
};
