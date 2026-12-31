// 1초에 500건이 오고, 요청 하나가 바깥 응답을 기다리는 동안 자리를 쥔다.
import { arrivals, seeded, mean } from '../cap-common/random.mjs';
import { serve } from '../cap-common/queue.mjs';

export const RATE = 500;
export const SEATS = 600;
export const SECONDS = 60;

const play = (hold, seats) => {
  const random = seeded(5);
  return serve(arrivals(random, RATE, SECONDS).map((arrive) => ({ arrive, work: hold * (0.5 + random()) })), seats);
};
// 처음으로 기다린 요청이 온 때
export const filledAt = (hold) => play(hold, SEATS).find(({ wait }) => wait > 0).arrive;

// 처음 60초를 본다. 줄은 비어 있는 채로 시작한다
export const minute = (hold, seats = SEATS) => {
  const served = play(hold, seats);
  const at = (time) => served.filter((one) => one.arrive <= time && one.end > time).length;
  const late = Array.from({ length: 200 }, (_, i) => 30 + i * 0.15);
  return {
    inside: mean(late.map(at)),
    waiting: served.filter((one) => one.start > SECONDS).length,
    perSecond: served.filter((one) => one.end > 30 && one.end <= SECONDS).length / 30,
    lastWait: served.at(-1).wait,
    hold: mean(served.map((one) => one.end - one.start)),
  };
};
