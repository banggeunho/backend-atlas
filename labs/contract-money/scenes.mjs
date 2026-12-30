// 반올림하는 자리와 달러를 센트로 바꾸는 방법이 만드는 차이를 센다.
import { pickOne, seeded } from '../cap-common/random.mjs';

const won = (value) => value.toLocaleString('en-US');
const cut = (price, rate) => Math.round((price * (100 - rate)) / 100);
const ORDERS = 10_000;

// 주문마다 물건 1~5개, 값은 1,000원부터 50,000원까지 1원 단위
export function orders(seed = 7) {
  const next = seeded(seed);
  return Array.from({ length: ORDERS }, () => Array.from({ length: 1 + pickOne(next, 5) }, () => 1000 + Math.floor(next() * 49_001)));
}
const sum = (list) => list.reduce((a, b) => a + b, 0);
export const gap = (prices, rate) => sum(prices.map((price) => cut(price, rate))) - cut(sum(prices), rate);

// 표 1. 줄마다 반올림한 합과 합계를 한 번 반올림한 값이 다른 주문
export function T1() {
  const all = orders();
  return [10, 15, 33].map((rate) => {
    const gaps = all.map((prices) => Math.abs(gap(prices, rate)));
    const off = gaps.filter((one) => one > 0).length;
    return [`${rate}%`, `${Math.round((off / ORDERS) * 100)}%`, `${Math.max(...gaps)}원`];
  });
}

// 표 2. 0.01달러부터 99.99달러까지 모든 값을 센트로 바꿔 본다.
const all = Array.from({ length: 9999 }, (_, i) => ({ cents: i + 1, text: ((i + 1) / 100).toFixed(2) }));
const wrong = (change) => all.filter(({ cents, text }) => change(text) !== cents).length;
export function T2() {
  const addTen = all.filter(({ cents, text }) => { let total = 0; for (let i = 0; i < 10; i += 1) total += Number(text); return total * 100 !== cents * 10; }).length;
  return [
    ['100을 곱하고 버림', `${won(wrong((text) => Math.trunc(Number(text) * 100)))}개`],
    ['100을 곱하고 반올림', `${won(wrong((text) => Math.round(Number(text) * 100)))}개`],
    ['같은 값을 소수로 열 번 더한 뒤 100을 곱함', `${won(addTen)}개`],
    ['글자를 점에서 나눠 정수로 읽음', `${won(wrong((text) => { const [a, b] = text.split('.'); return Number(a) * 100 + Number(b); }))}개`],
  ];
}
