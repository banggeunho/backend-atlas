// async 함수를 그대로 돌리는 가상 시계. 실제로 기다리지 않고 시각만 넘긴다. 단위는 밀리초다.
import { setImmediate as settle } from 'node:timers/promises';
import { makeClock } from './clock.mjs';

export const makeAsyncClock = () => {
  const clock = makeClock();
  const sleep = (ms) => new Promise((resolve) => { clock.at(Math.ceil(clock.now() + ms), resolve); });
  // 한 시각의 일이 끝까지 이어진 뒤에 다음 시각으로 간다.
  const run = async (until) => {
    while (clock.nextAt() <= until) {
      clock.run(clock.nextAt());
      await settle();
    }
  };
  return { now: clock.now, at: clock.at, sleep, run };
};
