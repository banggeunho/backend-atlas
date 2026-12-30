// 두 순위를 같은 정답으로 재고, 검색어를 몇 개 골랐을 때 더 나은 쪽을 틀리게 고르는지 계산한다.
import { seeded, mean } from '../cap-common/random.mjs';

// “방수 가방”의 상품마다 사람이 매긴 등급. 3은 딱 맞음, 0은 상관없음
export const GRADES = { 방수가방: 3, 방수배낭: 3, 가죽가방: 1, 방수케이스: 0, 가방걸이: 0, 천가방: 1, 방수신발: 0 };
export const RANKS = {
  '지금 순위': ['방수케이스', '가죽가방', '방수가방', '방수신발', '방수배낭'],
  '새 순위': ['방수가방', '방수배낭', '가방걸이', '방수신발', '가죽가방'],
  '셋째 후보': ['방수가방', '가죽가방', '천가방', '가방걸이', '방수신발'],
};
const GOOD = 1;
const gain = (grade, i) => (2 ** grade - 1) / Math.log2(i + 2);
const total = (grades) => grades.reduce((sum, grade, i) => sum + gain(grade, i), 0);
export const score = (ids, grades = GRADES) => {
  const mine = ids.map((id) => grades[id] ?? 0);
  const best = Object.values(grades).sort((a, b) => b - a).slice(0, ids.length);
  const found = mine.filter((grade) => grade >= GOOD).length;
  return {
    precision: found / ids.length,
    recall: found / Object.values(grades).filter((grade) => grade >= GOOD).length,
    ndcg: total(mine) / total(best),
  };
};
export const T1 = async () => Object.entries(RANKS).map(([label, ids]) => {
  const { precision, recall, ndcg } = score(ids);
  return [label, precision.toFixed(2), recall.toFixed(2), ndcg.toFixed(2)];
});

// 정규분포를 따르는 차이. 새 순위가 정말로 평균 0.02 낫지만 검색어마다 0.15쯤 흔들린다
const TRUE_GAIN = 0.02;
const SPREAD = 0.15;
const normal = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
export const T2 = async () => {
  const random = seeded(11);
  return [10, 50, 200, 1000].map((count) => {
    const means = Array.from({ length: 2000 }, () => mean(Array.from({ length: count }, () => TRUE_GAIN + SPREAD * normal(random))));
    const wrong = means.filter((value) => value < 0).length / means.length;
    return [`${count.toLocaleString('en-US')}개`, `${Math.round(wrong * 100)}%`];
  });
};
