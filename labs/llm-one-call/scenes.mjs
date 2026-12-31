import { seeded } from '../cap-common/random.mjs';
import { tokens } from '../llm-common/tokens.mjs';

export const SAME = {
  '한국어 문장': '받은 날부터 7일 안에 반품할 수 있습니다.',
  '같은 뜻의 영어': 'You can return it within 7 days of receiving it.',
  '주문 번호 하나': '20261228-000101',
  'JSON으로 적은 주문': '{"orderId":"20261228-000101","status":"delivering","items":[{"name":"방수 가방","count":1}]}',
  '들여쓴 같은 JSON': JSON.stringify({ orderId: '20261228-000101', status: 'delivering', items: [{ name: '방수 가방', count: 1 }] }, null, 2),
};

// 표 1. 글자 수와 토큰 수.
export function T1() {
  return Object.entries(SAME).map(([name, text]) => [name, `${[...text].length}자`, `${tokens(text)}개`]);
}

export const SCORES = { '7일': 3.0, '일주일': 2.2, '받은': 1.6, '14일': 0 };

export function chances(scores, temperature) {
  const parts = Object.entries(scores).map(([word, score]) => [word, Math.exp(score / temperature)]);
  const all = parts.reduce((sum, [, part]) => sum + part, 0);
  return Object.fromEntries(parts.map(([word, part]) => [word, part / all]));
}

export function pick(odds, random) {
  let left = random();
  for (const [word, chance] of Object.entries(odds)) {
    left -= chance;
    if (left < 0) return word;
  }
  return Object.keys(odds).at(-1);
}

// 표 2. 온도마다 후보가 뽑힐 확률과 1만 번 뽑아 나온 "14일".
export function T2() {
  return [0.2, 0.7, 1, 1.5].map((temperature) => {
    const odds = chances(SCORES, temperature);
    const random = seeded(7);
    const wrong = Array.from({ length: 10000 }, () => pick(odds, random)).filter((word) => word === '14일').length;
    return [String(temperature), `${(odds['7일'] * 100).toFixed(1)}%`, `${(odds['일주일'] * 100).toFixed(1)}%`, `${(odds['받은'] * 100).toFixed(1)}%`, `${wrong}번`];
  });
}
