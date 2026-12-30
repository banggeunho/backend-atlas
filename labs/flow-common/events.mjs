// 시각을 하루의 분으로 적은 이벤트. 같은 씨앗이면 늘 같은 줄이 나온다.
import { exponential, seeded } from '../cap-common/random.mjs';

export { exponential, seeded };
export const clock = (minutes) => { const m = ((Math.floor(minutes) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
export const n = (value) => Number(value).toLocaleString('en-US');
/** 하루에 고르게 생긴 주문. 대부분 곧 도착하고, 일부는 휴대폰이 끊겨 한참 뒤에 온다 */
export const lateOrders = (count, seed = 7) => {
  const random = seeded(seed);
  const delay = () => { const dice = random(); return dice < 0.97 ? exponential(random, 0.2) : dice < 0.995 ? exponential(random, 25) : 180 + random() * 900; };
  return Array.from({ length: count }, (_, id) => { const at = random() * 1440; return { id, at, arrive: at + delay() }; }).sort((a, b) => a.arrive - b.arrive);
};
