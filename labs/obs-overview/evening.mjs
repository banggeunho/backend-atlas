// 저녁 8시부터 10분 동안의 요청. 주문 화면 가운데 쿠폰 서버의 셋째 대를 지난 것만 절반이 3초 걸린다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const [COUNT, ORDERS] = [40_000, 0.025];
export const makeEvening = (broken) => {
  const random = seeded(31);
  return Array.from({ length: COUNT }, () => {
    const order = random() < ORDERS;
    const coupon = order ? `쿠폰 ${pickOne(random, 4) + 1}번` : null;
    const usual = 40 + 160 * random();
    // 고장이 없는 날에도 같은 수만큼 뽑아, 두 저녁의 요청이 똑같게 한다.
    const [stuck, extra] = [random() < 0.5, random()];
    return { order, coupon, ms: broken && coupon === '쿠폰 3번' && stuck ? 2900 + 300 * extra : usual, failed: random() < 0.002 };
  });
};
