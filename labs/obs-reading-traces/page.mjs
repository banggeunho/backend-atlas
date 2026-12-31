// 주문 상세 화면 하나를 흉내 내고 추적을 남긴다. 한 구간의 시간을 바꾸면 전체를 처음부터 다시 돌린다.
import { makeClock } from '../obs-common/clock.mjs';

export const USUAL = { login: 30, coupon: 300, orders: 40, prices: 10, priceQueries: 24, gap: 120, shipping: 90 };
export const BATCHED = { priceQueries: 1 };

export const openPage = async (times = USUAL) => {
  const clock = makeClock();
  const spans = [];
  const span = async (name, parent, work) => {
    const one = { id: spans.length + 1, parentId: parent?.id ?? null, name, start: clock.now() };
    spans.push(one);
    await work(one);
    one.end = clock.now();
    return one;
  };
  const call = (name, parent, ms) => span(name, parent, () => clock.wait(ms));
  const lines = (page) => span('주문 내용', page, async (self) => {
    await call('주문 조회', self, times.orders);
    for (let i = 0; i < times.priceQueries; i += 1) await call('가격 조회', self, times.prices);
  });
  const done = span('주문 상세 화면', null, async (page) => {
    await call('로그인 확인', page, times.login);
    await Promise.all([call('쿠폰 조회', page, times.coupon), lines(page)]);
    await clock.wait(times.gap);
    await call('배송 조회', page, times.shipping);
  });
  await clock.run();
  const root = await done;
  return { root, spans, ms: root.end - root.start };
};
