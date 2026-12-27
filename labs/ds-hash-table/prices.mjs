// 본문에 싣는 코드. 번호가 촘촘한 정수일 때만 쓸 수 있다.
const EMPTY = -1;
const checkWon = (won) => {
  if (Number.isInteger(won)
    && won >= 0 && won < 2 ** 31) return;
  throw new RangeError(`가격: ${won}`);
};

export const createPrices = (size) => {
  if (!Number.isSafeInteger(size)
    || size < 1)
    throw new RangeError(`크기: ${size}`);
  const prices = new Int32Array(size);
  prices.fill(EMPTY);
  const check = (id) => {
    if (Number.isInteger(id)
      && id >= 0 && id < prices.length)
      return;
    throw new RangeError(`번호: ${id}`);
  };
  return {
    set(id, won) {
      check(id);
      checkWon(won);
      prices[id] = won;
    },
    get(id) {
      check(id);
      const won = prices[id];
      if (won !== EMPTY) return won;
    },
  };
};
