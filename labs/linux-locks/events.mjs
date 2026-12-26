import { positiveInteger } from './settings.mjs';

export const PRODUCTS = 1000;
const LINES = 1000;
// 기본은 다섯 건 가운데 한 건이 할인 상품(0번)의 조회다. 1000이면 거의 고르게 퍼진다.
const HOT_EVERY = positiveInteger('HOT_EVERY', process.env.HOT_EVERY ?? 5);

const productOf = (i) => (i % HOT_EVERY === 0 ? 0 : (i * 7) % PRODUCTS);

export const makeLines = () =>
  Array.from({ length: LINES }, (_, i) =>
    JSON.stringify({ product: productOf(i), path: `/products/${productOf(i)}`, member: 100000 + i, device: 'app', at: 1790000000000 + i }));

export const parse = (line) => JSON.parse(line).product;
