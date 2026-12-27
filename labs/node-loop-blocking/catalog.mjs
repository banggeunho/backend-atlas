const PRODUCTS = 20_000;
const OPTIONS = 8;
const BRANDS = 300;
const PROMOTIONS = 360;
const CATEGORIES = ['상의', '하의', '신발', '가방'];

const createOption = (productId) => (_, index) => ({
  id: `${productId}-${index}`,
  color: ['검정', '회색', '남색'][index % 3],
  stock: (productId * index) % 9,
});

const createProduct = (_, id) => ({
  id,
  name: `겨울 니트 스웨터 ${id}`,
  brand: `브랜드 ${id % BRANDS}`,
  category: CATEGORIES[id % CATEGORIES.length],
  price: 10_000 + ((id * 370) % 90_000),
  options: Array.from({ length: OPTIONS }, createOption(id)),
});

const createPromotion = (_, id) => ({
  category: CATEGORIES[id % CATEGORIES.length],
  brands: Array.from({ length: 60 }, (_, index) => `브랜드 ${(id * 7 + index * 5) % BRANDS}`),
  minPrice: (id % 5) * 10_000,
  rate: 0.05 + (id % 6) * 0.05,
});

export const createCatalog = () => ({
  products: Array.from({ length: PRODUCTS }, createProduct),
  promotions: Array.from({ length: PROMOTIONS }, createPromotion),
});

export function matchPromotions(product, promotions) {
  return promotions.filter(
    (promotion) => promotion.category === product.category && promotion.minPrice <= product.price && promotion.brands.includes(product.brand),
  );
}

export function priceOf(product, promotions) {
  const rate = Math.max(0, ...matchPromotions(product, promotions).map((promotion) => promotion.rate));
  return { id: product.id, name: product.name, price: product.price, salePrice: Math.round(product.price * (1 - rate)) };
}

export function priceAll(products, promotions) {
  return products.map((product) => priceOf(product, promotions));
}
