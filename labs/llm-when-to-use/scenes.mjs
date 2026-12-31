import { QUESTIONS } from '../llm-common/questions.mjs';

const ORDER = /(?<!\d)\d{8}-\d{6}(?!\d)/;
const ASK = /배송|도착|언제|어디/;
const MORE = /취소|반품|교환|환불|빠졌|바꾸|없어요|배송비/;

export const RULES = {
  '낱말만 봄': (text) => ASK.test(text),
  '주문 번호와 낱말': (text) => ORDER.test(text) && ASK.test(text),
  '번호가 하나이고 다른 뜻이 없을 때만': (text) => ORDER.test(text) && text.split(ORDER).length === 2 && ASK.test(text) && !MORE.test(text),
};

// 표 1. 규칙이 "배송 조회"로 맡은 문의와 그중 틀린 것.
export function T1() {
  return Object.entries(RULES).map(([name, rule]) => {
    const taken = QUESTIONS.filter((one) => rule(one.text));
    const wrong = taken.filter((one) => one.kind !== 'delivery').length;
    return [name, `${taken.length}건`, `${wrong}건`, `${QUESTIONS.length - taken.length}건`];
  });
}

export const PRICE = { person: 1500, model: 20 };

export function neededRight(loss, price = PRICE) {
  return 1 - (price.person - price.model) / loss;
}

// 표 2. 틀렸을 때 잃는 돈에 따라 모델이 맞혀야 하는 비율.
export function T2() {
  return [['다시 묻게 됨', 3000], ['틀린 규정을 믿음', 15000], ['잘못 환불함', 60000], ['개인정보가 샘', 3000000]]
    .map(([name, loss]) => [name, `${loss.toLocaleString('en-US')}원`, `${(neededRight(loss) * 100).toFixed(loss > 1e6 ? 2 : 1)}%`]);
}
