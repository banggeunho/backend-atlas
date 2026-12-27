// 상품 정보를 메모리에 들고 있으면서 목록을 만든다. 요청마다 만드는 임시 객체의 양이 방법마다 다르다.
const createProduct = (id) => ({
  id,
  name: `상품 ${id} 면 반소매 티셔츠`,
  brand: `브랜드 ${id % 997}`,
  image: `/items/${id}/main.jpg`,
  category: id % 40,
  listPrice: 1_000 * ((id % 90) + 10),
  rating: (id % 50) / 10,
  reviews: (id * 7) % 5_000,
});

export const createCatalog = (size) => Array.from({ length: size }, (_, id) => createProduct(id));

const pickIds = (size, seed, count) => Array.from({ length: count }, (_, i) => (seed * 7_919 + i * 31) % size);
const priceOf = (product, rate) => Math.round(product.listPrice * (1 - rate));

// 기다리기 전에 상품을 통째로 복사해 둔다.
const copyFirst = async (catalog, { seed, count, getRate }) => {
  const items = pickIds(catalog.length, seed, count).map((id) => ({ ...catalog[id], price: 0, badge: '' }));
  const rate = await getRate();
  const priced = items.map((item) => ({ ...item, price: priceOf(item, rate), badge: rate > 0 ? '할인' : '' }));
  return JSON.stringify(priced.map(({ id, name, image, price, badge }) => ({ id, name, image, price, badge })));
};

// 할인율을 먼저 받고, 화면에 필요한 칸만 한 번 만든다.
const copyLess = async (catalog, { seed, count, getRate }) => {
  const rate = await getRate();
  const badge = rate > 0 ? '할인' : '';
  const toItem = (id) => {
    const product = catalog[id];
    return { id, name: product.name, image: product.image, price: priceOf(product, rate), badge };
  };
  return JSON.stringify(pickIds(catalog.length, seed, count).map(toItem));
};

export const LISTS = { copy: copyFirst, less: copyLess };
