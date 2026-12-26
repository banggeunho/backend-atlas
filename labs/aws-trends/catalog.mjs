const PRODUCTS = 1_000;
const PER_CATEGORY = 50;
const PER_PAGE = 25;
const BEST = 100;
const EVENTS = 10;
const PER_EVENT = 10;

const range = (length, start = 0) => Array.from({ length }, (_, i) => start + i);
const productTags = (ids) => ids.map((id) => `product:${id}`);

const details = range(PRODUCTS).map((id) => ({ path: `/products/${id}`, products: [id], list: [] }));
const categoryPages = range(PRODUCTS / PER_PAGE).map((n) => {
  const category = Math.floor((n * PER_PAGE) / PER_CATEGORY);
  const page = n % (PER_CATEGORY / PER_PAGE);
  return { path: `/categories/${category}/${page}`, products: range(PER_PAGE, n * PER_PAGE), list: [] };
});
const best = { path: '/best', products: range(BEST), list: ['list:best'] };
const events = range(EVENTS).map((n) => ({
  path: `/events/${n}`,
  products: range(PER_EVENT).map((i) => n + i * EVENTS),
  list: [],
}));

export const PAGES = [...details, ...categoryPages, best, ...events];

// 태그는 앞에서부터 50개만 쓰이므로 목록 자체의 태그를 상품 태그보다 먼저 적는다.
export const tagsOf = ({ list, products }) => [...list, ...productTags(products)];

export const createCatalog = () => {
  const prices = new Map(range(PRODUCTS).map((id) => [id, 10_000]));
  return {
    change: (id, price) => prices.set(id, price),
    render: ({ products }) => JSON.stringify(products.map((id) => [id, prices.get(id)])),
  };
};
