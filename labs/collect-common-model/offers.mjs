// 뜻이 다른 세 판매처의 답을 만들고, 읽는 방법마다 최저가를 얼마나 틀리는지 센다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const VENDORS = ['ga', 'na', 'da'];
const SHIP = 3000;
// 가의 price에는 배송비가 들어 있다. 다는 나와 같은 모양으로 준다.
const answerOf = (vendor, item, empty) => {
  if (vendor === 'ga') return { price: empty ? '' : `${item + SHIP}`, delivery: `${SHIP}` };
  return { price: empty ? null : item, ship_fee: SHIP };
};
export const makeProducts = (count = 1000) => {
  const random = seeded(8);
  return Array.from({ length: count }, () => {
    const base = 10_000 + pickOne(random, 40_000);
    return VENDORS.map((vendor) => {
      const item = Math.round(base * (0.9 + random() * 0.2));
      return { vendor, item, raw: answerOf(vendor, item, random() < 0.05) };
    });
  });
};
const cheapest = (offers) => offers.filter(({ price }) => price !== null).reduce((low, one) => (low && low.price <= one.price ? low : one), null);

// readPrice(vendor, raw)가 돌려준 가격으로 고른 최저가를 진짜와 견준다.
export const judge = (products, readPrice) => {
  const seen = products.map((offers) => ({
    truth: cheapest(offers.map(({ vendor, item }) => ({ vendor, price: item }))),
    shown: cheapest(offers.map(({ vendor, raw }) => ({ vendor, price: readPrice(vendor, raw) }))),
  }));
  return {
    wrong: seen.filter(({ truth, shown }) => shown?.vendor !== truth.vendor).length,
    zero: seen.filter(({ shown }) => shown?.price === 0).length,
  };
};
