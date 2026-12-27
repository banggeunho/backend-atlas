// 본문에 싣는 코드. order와 createProducts의 바깥쪽만 시험하려고 더했다.
export const createLru = (limit) => {
  const items = new Map();
  return {
    get(key) {
      if (!items.has(key)) return;
      const value = items.get(key);
      items.delete(key); // 빼서
      items.set(key, value); // 맨 뒤로
      return value;
    },
    set(key, value) {
      items.delete(key);
      items.set(key, value);
      if (items.size <= limit) return;
      // 맨 앞이 가장 오래 쓰지 않은 것
      const [oldest] = items.keys();
      items.delete(oldest);
    },
    order: () => [...items.keys()],
  };
};

export const createProducts = ({ cache, db }) => {
  // 손님: 없으면 읽어서 캐시에 넣는다
  const getProduct = async (id) => {
    const cached = cache.get(id);
    if (cached) return cached;
    const product =
      await db.findProduct(id);
    if (product) cache.set(id, product);
    return product;
  };

  // 배치: 캐시를 읽지도 채우지도 않는다
  const readForBatch = (id) =>
    db.findProduct(id);
  return { getProduct, readForBatch };
};
