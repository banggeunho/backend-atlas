import { seeded } from '../cap-common/random.mjs';

const KINDS = { 환불: 0.2, 배송: 0.4, 규정: 0.3, 기타: 0.1 };
export const OLD = { 환불: 0.7, 배송: 0.95, 규정: 0.9, 기타: 0.8 };
export const NEW = { 환불: 0.9, 배송: 0.87, 규정: 0.9, 기타: 0.8 };

export const overall = (rates) => Object.entries(KINDS).reduce((sum, [kind, part]) => sum + part * rates[kind], 0);
const percent = (value) => `${(value * 100).toFixed(0)}%`;

// 표 1. 종류마다 맞은 비율. 전체는 문의의 비율로 무게를 준 것이다.
export function T1() {
  const rows = Object.entries(KINDS).map(([kind, part]) => [kind, percent(part), percent(OLD[kind]), percent(NEW[kind])]);
  return [...rows, ['전체', '100%', `${(overall(OLD) * 100).toFixed(1)}%`, `${(overall(NEW) * 100).toFixed(1)}%`]];
}

// 배송이 95%에서 87%로 나빠졌을 때, 배송 문의 n개로 두 프롬프트를 재서 새것이 나쁘다고 나온 비율.
export function noticed(count, { before = OLD.배송, after = NEW.배송, runs = 4000 } = {}) {
  const random = seeded(31);
  const draw = (rate) => { let right = 0; for (let i = 0; i < count; i += 1) if (random() < rate) right += 1; return right / count; };
  let worse = 0;
  let sure = 0;
  for (let run = 0; run < runs; run += 1) {
    const [a, b] = [draw(before), draw(after)];
    if (b < a) worse += 1;
    if (a - b > 2 * Math.sqrt((a * (1 - a) + b * (1 - b)) / count)) sure += 1;
  }
  return { worse: worse / runs, sure: sure / runs };
}

export function T2() {
  return [10, 50, 200, 500].map((count) => { const { worse, sure } = noticed(count); return [`${count}개`, ...[worse, sure].map((value) => `${(value * 100).toFixed(1)}%`)]; });
}
