// 상품 이름 여섯 개를 분석기마다 넣고, 나온 단어와 찾은 상품을 모은다.
import { settings } from '../search-common/analysis.mjs';

const ANALYZERS = ['standard', 'nori', 'ko', 'ngram2'];
export const NAMES = ['나이키 운동화 검정', '나이키운동화 흰색', '아디다스 운동복 상의', '에어팟 케이스 투명', '아이폰케이스 투명', '동화책 전집'];
const TEXTS = ['운동화', '운동화 검정', '에어팟 케이스', '아이폰케이스'];
const QUERIES = ['나이키운동화', '운동화', '아이폰 케이스', '운동', '동화'];

export const prepare = async (search) => {
  await search.create('names', { settings, properties: Object.fromEntries(ANALYZERS.map((one) => [one, { type: 'text', analyzer: one }])) });
  await search.load('names', NAMES.map((name, index) => ({ id: String(index + 1), ...Object.fromEntries(ANALYZERS.map((one) => [one, name])) })));
};
export const T1 = (search) => Promise.all(TEXTS.map(async (text) =>
  [text, ...await Promise.all(['standard', 'nori', 'ko'].map(async (one) => (await search.words('names', one, text)).join(', ')))]));
const hits = async (search, field, query) => {
  const ids = await search.ids('names', { query: { match: { [field]: { query, operator: 'and' } } } });
  return ids.sort().join(', ') || '없음';
};
export const T2 = (search) => Promise.all(QUERIES.map(async (query) => [query, ...await Promise.all(ANALYZERS.map((one) => hits(search, one, query)))]));
