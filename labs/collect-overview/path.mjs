// 보온병의 가격이 여섯 단계를 지나는 작은 길. 한 단계만 틀리게 할 수 있다.
const [BEFORE, FLASK] = [21000, { id: 'flask', volume: 500 }];
const rawOf = {
  ga: { product: 'g1', volume: 500, raw: { price: 26000, delivery: 3000 } },
  na: { product: 'n1', volume: 500, raw: { price: 25000, sale_price: 22000, ship_fee: 3000 } },
  small: { product: 'g2', volume: 350, raw: { price: 19000, delivery: 3000 } },
};
const receive = (fault) => {
  const list = [['ga', rawOf.ga], ['na', rawOf.na], ['ga', rawOf.small]].map(([vendor, one]) => ({ vendor, ...structuredClone(one) }));
  if (fault === 'receive') return [];
  if (fault === 'inspect') list[1].raw.sale_price /= 10;
  return list;
};
const convertAll = (fault, CONVERT, list) => list.map(({ vendor, raw, ...rest }) => {
  const { sale_price: sale, ...plain } = raw;
  return { ...rest, price: CONVERT[vendor](fault === 'convert' ? plain : { ...plain, sale_price: sale }).price };
});
const link = (fault, offers) => offers.filter(({ volume }) => fault === 'link' || volume === FLASK.volume);
const pick = (offers) => (offers.length ? Math.min(...offers.map(({ price }) => price)) : BEFORE);
const inspect = (fault, price) => (fault === 'inspect' || price > BEFORE / 2 ? price : BEFORE);

export const walk = (fault, CONVERT) => {
  const shop = inspect(fault, pick(link(fault, convertAll(fault, CONVERT, receive(fault)))));
  const channel = fault === 'send' ? BEFORE : shop;
  return [shop, channel];
};
export const FAULTS = [null, 'receive', 'convert', 'link', 'inspect', 'send'];
