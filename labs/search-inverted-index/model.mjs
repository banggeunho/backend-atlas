// 상품 20만 개의 이름으로 역색인을 만들고, 검색할 때 읽은 번호의 수를 센다.
import { makeProducts } from '../search-common/products.mjs';

export const COUNT = 200_000;
export const products = makeProducts(COUNT);
export const QUERIES = ['운동화', '운동화 검정', '화분 분홍 271', '운동화 낚싯대'];
const n = (value) => value.toLocaleString('en-US');
// 숫자 자리를 읽을 때마다 센다. 단어 하나면 목록을 처음부터 끝까지 읽는다.
const counted = (list, count) => new Proxy(list, { get: (target, key) => { if (typeof key === 'string' && /^\d+$/.test(key)) count.reads += 1; return Reflect.get(target, key); } });

export const search = ({ build, find }) => {
  const lists = build(products, (name) => name.split(' '));
  return QUERIES.map((query) => {
    const words = query.split(' ');
    const count = { reads: 0 };
    const watched = new Map(words.filter((word) => lists.has(word)).map((word) => [word, counted(lists.get(word), count)]));
    const found = find(watched, words);
    return { query, reads: words.length === 1 ? found.length : count.reads, found: found.length, longest: Math.max(...words.map((word) => lists.get(word)?.length ?? 0)) };
  });
};
export const T1 = (tools) => search(tools).map(({ query, reads, found }) => [query, n(COUNT), n(reads), n(found)]);
