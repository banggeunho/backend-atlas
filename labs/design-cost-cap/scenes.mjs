// 한 달 비용의 표에서 줄이는 방법을 하나씩 더해 남는 비용과 바뀌는 약속을 셈한다. 금액과 줄어드는 비율은 모두 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/10-cost-cap');
const COST = { 서버: 400, DB: 350, '로그와 지표': 200, '파일과 전송': 150, '시험 환경': 100 };
const total = (cost) => Object.values(cost).reduce((sum, value) => sum + value, 0);
const won = (value) => `${Math.round(value).toLocaleString('en-US')}만 원`;
const STEPS = [
  ['밤과 주말에 시험 환경을 끔', { '시험 환경': 0.3 }, '없음'],
  ['로그를 3개월에서 2주로', { '로그와 지표': 0.4 }, '한 달 전 일을 못 찾음'],
  ['쓰는 만큼으로 서버 크기를 맞춤', { 서버: 0.6 }, '몰릴 때 늘리는 데 몇 분'],
  ['오래된 파일을 싼 곳으로', { '파일과 전송': 0.6 }, '옛 파일은 늦게 열림'],
  ['통계용 DB를 없애고 밤에 계산', { DB: 0.55 }, '통계가 하루 늦음'],
];
export const T1 = async () => {
  const { apply } = await book.evaluate('줄인 뒤의 비용', {}, ['apply']);
  let cost = COST;
  return [['지금', won(total(cost)), '없음'], ...STEPS.map(([name, change, lost]) => { cost = apply(cost, change); return [name, won(total(cost)), lost]; })];
};
export const T2 = async () => {
  const { perOrder } = await book.evaluate('주문 하나에 드는 돈', {}, ['perOrder']);
  return [['지금', 1_200, 30], ['주문이 두 배, 비용도 두 배', 2_400, 60], ['주문이 두 배, 비용은 1.3배', 1_560, 60], ['주문은 그대로, 비용만 절반', 600, 30]]
    .map(([name, cost, orders]) => [name, won(cost), `${orders}만 건`, `${Math.round(perOrder(cost, orders) * 10) / 10}원`]);
};
