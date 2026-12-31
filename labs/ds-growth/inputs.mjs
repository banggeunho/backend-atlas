// 시드를 고정한 mulberry32. 같은 시드는 같은 입력을 만든다.
export const createRandom = (seed) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
};

const shuffle = (items, random) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

export const createProducts = (count, random) =>
  shuffle(Array.from({ length: count }, (_, i) => ({ id: i + 1, name: `상품 ${i + 1}` })), random);

// 어느 상품의 주문인지는 pick이 정한다. 기본은 모든 상품에 고르게 나눈다.
export const createOrders = (count, products, random, pick = () => products[Math.floor(random() * products.length)].id) =>
  Array.from({ length: count }, (_, i) => ({ no: `O-${i + 1}`, productId: pick(i) }));

export const createCase = (orderCount, productCount, seed = 1) => {
  const random = createRandom(seed);
  const products = createProducts(productCount, random);
  return { products, orders: createOrders(orderCount, products, random) };
};
