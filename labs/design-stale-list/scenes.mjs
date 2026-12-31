// 목록이 5분 늦은 가게에서 손님이 결제까지 가는 동안 가격과 재고가 바뀐다. 어디에서 다시 확인하는지에 따라 잘못 받은 주문을 센다.
import { exponential, seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/06-stale-list');
const [SHOPPERS, LATE] = [10_000, 5];
const EVERY = { price: 600, stock: 400 };
/** 손님마다: 상세를 여는 때, 담는 때, 결제하는 때(분)와 가격·재고가 바뀌는 때 */
const shoppers = () => {
  const random = seeded(31);
  return Array.from({ length: SHOPPERS }, () => {
    const open = random() * 2;
    const cart = open + exponential(random, 3);
    const pay = cart + exponential(random, 20);
    return { open, cart, pay, price: -LATE + exponential(random, EVERY.price), stock: -LATE + exponential(random, EVERY.stock) };
  });
};
const at = (one, time) => ({ price: one.price <= time ? 1_200 : 1_000, stock: one.stock <= time ? 0 : 1 });
const PLANS = {
  '확인하지 않음': [],
  '상세를 열 때': ['open'],
  '상세와 담을 때': ['open', 'cart'],
  '결제 직전': ['pay'],
  '셋 모두': ['open', 'cart', 'pay'],
};
export const T1 = async () => {
  const { changes } = await book.evaluate('본 값과 지금 값 견주기', {}, ['changes']);
  const list = shoppers();
  return Object.entries(PLANS).map(([name, places]) => {
    const count = { wrong: 0, surprised: 0 };
    for (const one of list) {
      let seen = { price: 1_000, stock: 1 };
      let left = false;
      for (const place of places) {
        const now = at(one, one[place]);
        const found = changes(seen, now);
        seen = now;
        if (found.length && place === 'pay') count.surprised += 1;
        if (now.stock === 0) { left = true; break; }
      }
      if (!left && changes(seen, at(one, one.pay)).length) count.wrong += 1;
    }
    return [name, `${count.wrong.toLocaleString('en-US')}건`, `${count.surprised.toLocaleString('en-US')}명`];
  });
};
