// 오류 예산의 셈에 쓰는 모형. 한 달은 30일로 놓는다.
import { arrivals, seeded } from '../cap-common/random.mjs';

// 하루 가운데 시각마다 평균의 몇 배가 오는지. 스물네 값의 평균은 1이다.
const SHAPE = [0.5, 0.3, 0.2, 0.1, 0.1, 0.2, 0.4, 0.8, 1.1, 1.2, 1.2, 1.3, 1.4, 1.2, 1.1, 1.1, 1.2, 1.3, 1.4, 1.7, 2.0, 2.2, 1.6, 0.4];
const DAILY = 1_000_000;
export const MONTHLY = DAILY * 30;
export const failedIn = (hour, minutes) => Math.round((DAILY / 24 / 60) * SHAPE[hour] * minutes);
export const shapeMean = SHAPE.reduce((sum, one) => sum + one, 0) / 24;

// 2,000번에 한 번 실패하는 멀쩡한 서비스를 여러 달 돌려, 약속을 어긴 것으로 나온 달을 센다.
export const falseAlarms = (perMonth, isBroken, months = 20_000) => {
  const random = seeded(77);
  const badMonths = Array.from({ length: months }, () => arrivals(random, perMonth / 2_000, 1).length);
  return badMonths.filter((bad) => isBroken(perMonth, bad)).length / months;
};

// 부르는 곳마다 한 달에 정해진 만큼 따로 멈춘다. 하나라도 멈춘 분을 센다.
export const downMinutes = (places, each) => {
  const [random, MONTH] = [seeded(9), 30 * 24 * 60];
  const down = new Set();
  for (let place = 0; place < places; place += 1) {
    const start = Math.floor(random() * (MONTH - each));
    for (let i = 0; i < each; i += 1) down.add(start + i);
  }
  return down.size;
};
