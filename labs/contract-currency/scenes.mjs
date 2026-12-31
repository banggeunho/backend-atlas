// 통화마다 다른 자릿수와, 환율로 바꿨다가 되돌린 금액을 센다.
const comma = (value) => value.toLocaleString('en-US');
const DIGITS = { JPY: 0, KRW: 0, USD: 2, KWD: 3 };
const NAMES = { JPY: '엔', KRW: '원', USD: '달러', KWD: '쿠웨이트 디나르' };

// 표 1. 화면의 1,000을 늘 100배 해서 보냈을 때 결제사가 읽는 값
export const T1 = () => Object.entries(DIGITS).map(([code, digits]) => [`1,000${NAMES[code]}`, comma(1000 * 10 ** digits), '100,000', `${comma(100_000 / 10 ** digits)}${NAMES[code]}`]);

// 표 2. 1센트부터 100달러까지를 원으로 청구한다. 결제한 날 1달러 1,400원, 환불하는 날 1,450원으로 정했다.
const cents = Array.from({ length: 10_000 }, (_, i) => i + 1);
const toWon = (value, rate) => Math.round((value * rate) / 100);
const toCents = (value, rate) => Math.round((value * 100) / rate);
const show = (label, back) => {
  const gaps = cents.map((value) => Math.abs(back(value) - toWon(value, 1400)));
  return [label, `${comma(gaps.filter((gap) => gap > 0).length)}개`, `${comma(Math.max(...gaps))}원`];
};
export const wonBack = (amount) => toWon(toCents(amount, 1400), 1400);
export function T2() {
  const wons = Array.from({ length: 10_000 }, (_, i) => i + 1);
  const gaps = wons.map((amount) => Math.abs(wonBack(amount) - amount));
  return [
    show('환불하는 날의 환율로 다시 계산', (value) => toWon(value, 1450)),
    ['원을 센트로 바꿨다가 같은 환율로 되돌림', `${comma(gaps.filter((gap) => gap > 0).length)}개`, `${Math.max(...gaps)}원`],
  ];
}
