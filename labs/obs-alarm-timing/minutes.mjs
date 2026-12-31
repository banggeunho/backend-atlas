// 분마다의 요청과 실패를 만들고, 경보 설정마다 언제 울리는지 잰다.
import { seeded } from '../collect-common/random.mjs';

export const START = 60;
const [DAY, NIGHT, USUAL] = [200, 2, 0.003];
const times = (random, count, chance) => Array.from({ length: count }, random).filter((one) => one < chance).length;
// 평균이 mean인 건수. 한가한 밤에는 0건인 분도 있다.
const arrivals = (random, mean) => times(random, mean * 10, 0.1);
const minutes = (length, seed, { mean = () => DAY, chance = () => USUAL, dead = () => false }) => {
  const random = seeded(seed);
  return Array.from({ length }, (_, at) => {
    const requests = arrivals(random, mean(at));
    const failed = times(random, requests, chance(at));
    return dead(at) ? { requests: 0, failed: 0, alive: null } : { requests, failed, alive: 1 };
  });
};
const after = (chance) => ({ chance: (at) => (at < START ? USUAL : chance(at - START)) });
export const TROUBLES = {
  sudden: minutes(240, 1, after(() => 0.3)),
  slowly: minutes(240, 2, after((m) => Math.min(0.5, USUAL + m * 0.0025))),
  blinking: minutes(240, 3, after((m) => (m % 4 < 2 ? 0.3 : USUAL))),
  silent: minutes(240, 4, { dead: (at) => at >= START }),
};
export const QUIET_WEEK = minutes(7 * 1440, 5, { mean: (at) => (at % 1440 < 360 ? NIGHT : DAY) });

// 끝이 at인 창 하나의 값. 요청이 없으면 값도 없고, least건보다 적으면 0%로 센다.
const failureRate = (list, at, period, least) => {
  const part = list.slice(Math.max(0, at - period + 1), at + 1);
  const requests = part.reduce((sum, one) => sum + one.requests, 0);
  if (requests === 0) return null;
  return requests >= least && part.reduce((sum, one) => sum + one.failed, 0) / requests > 0.05;
};
const points = (at, period, of, value) => Array.from({ length: of + 2 }, (_, i) => value(at - (of + 1 - i) * period));

// 울리기 시작한 분들. judge는 원고의 함수다.
export const ringing = (judge, list, { period, need, of, least = 1, heartbeat = false }) => {
  const rings = [];
  let was = false;
  for (let at = period * (of + 2); at < list.length; at += 1) {
    const rate = judge(points(at, period, of, (end) => failureRate(list, end, period, least)), { need, of, blank: false });
    const dead = heartbeat && judge(points(at, 1, 3, (end) => (list[end].alive === null ? null : false)), { need: 3, of: 3, blank: true });
    if ((rate || dead) && !was) rings.push(at);
    was = rate || dead;
  }
  return rings;
};
