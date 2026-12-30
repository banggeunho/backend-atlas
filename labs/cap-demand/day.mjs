// 하루 주문 6만 건의 가짜 기록. 시간대마다 몫이 다르고, 20시에 알림을 보낸다.
import { seeded } from '../cap-common/random.mjs';

const SHARE = [2, 1, 1, 1, 1, 1, 2, 3, 4, 5, 5, 5, 6, 5, 5, 5, 5, 5, 6, 7, 8, 8, 6, 3]; // 합 100
export const ORDERS = 60_000;
const ALARM = 6_000; // 알림을 보고 10분 안에 온 주문

export const orderTimes = () => {
  const random = seeded(11);
  const usual = SHARE.flatMap((share, hour) =>
    Array.from({ length: (ORDERS - ALARM) * share / 100 }, () => (hour + random()) * 3600));
  // 알림 직후에 몰리고 갈수록 준다
  const rush = Array.from({ length: ALARM }, () => 20 * 3600 + 600 * random() ** 1.5);
  return [...usual, ...rush].sort((a, b) => a - b);
};

// 주문 하나에 딸린 요청 40건은 주문과 같은 때에 온다고 본다. 1초에 rate건을 온 차례로 끝낼 때 가장 오래 기다린 시간(초)
export const longestWait = (rate, perOrder = 40) => {
  const requests = orderTimes().flatMap((at) => Array.from({ length: perOrder }, () => at));
  let free = 0;
  let longest = 0;
  for (const at of requests) {
    longest = Math.max(longest, free - at);
    free = Math.max(free, at) + 1 / rate;
  }
  return longest;
};
