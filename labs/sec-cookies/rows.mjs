// Chrome에서 적은 요청(result.json)을 표의 줄로 바꾼다
import { readFileSync } from 'node:fs';

const { fresh, after130s } = JSON.parse(readFileSync(new URL('./result.json', import.meta.url), 'utf8'));
const cell = (name, at) => {
  const [now, later] = [fresh, after130s].map((hits) => hits[at].cookies.includes(name));
  if (now && !later) return '바로 뒤에만 감';
  if (!now && later) return '나중에만 감';
  return now ? '감' : '안 감';
};
const labels = ['다른 사이트의 링크를 누름', '다른 사이트의 폼이 POST', '다른 사이트가 부른 그림', '다른 사이트의 fetch POST', null, '블로그 주소의 폼이 POST', '우리 화면의 폼이 POST'];
export const T1 = () => labels.flatMap((label, at) => (label ? [[label, ...['none', 'lax', 'strict', 'unset'].map((name) => cell(name, at))]] : []));

const kinds = { '다른 사이트의 폼': 1, '다른 사이트의 fetch, 글자': 3, '다른 사이트의 fetch, JSON': 4, '블로그 주소의 폼': 5, '우리 화면의 폼': 6 };
export const T2 = (allow) => Object.entries(kinds).map(([label, at]) => {
  const { method, site } = fresh[at];
  const arrived = method === 'POST';
  const passed = arrived && allow({ method, headers: { 'sec-fetch-site': site } });
  return [label, arrived ? '도착함' : '먼저 묻는 요청만', site, passed ? '통과' : arrived ? '거절' : '오지 않음'];
});
