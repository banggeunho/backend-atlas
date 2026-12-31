// 같은 테스트를 하루의 여러 시각에 돌린다. 컴퓨터의 시계 대신 node:test의 가짜 시계를 쓴다.
import { mock } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/01-injection');
const { canUse } = await book.evaluate('안에서 시계를 보는 코드', {}, ['canUse']).catch(() => ({}));
const { makeCoupons } = await book.evaluate('시계와 번호를 밖에서 받기', {}, ['makeCoupons']).catch(() => ({}));
export { canUse, makeCoupons };

const HOUR = 3_600_000;
// 한 시간 전에 만든 쿠폰은 쓸 수 있어야 한다고 적은 테스트
const oldTest = () => canUse({ madeAt: new Date(Date.now() - HOUR) }) === true;
const noon = new Date('2026-12-30T12:00:00+09:00');
const newTest = () => makeCoupons({ now: () => noon, newId: () => 'c1' }).canUse({ madeAt: new Date(noon - HOUR) }) === true;

export function atClock(text, work) {
  mock.timers.enable({ apis: ['Date'], now: new Date(text) });
  try { return work(); } finally { mock.timers.reset(); }
}
const said = (ok) => (ok ? '통과' : '실패');
export const T1 = () => [['낮 2시', '30T14:00'], ['밤 11시 30분', '30T23:30'], ['밤 12시 30분', '31T00:30'], ['새벽 1시 30분', '31T01:30']]
  .map(([label, at]) => [label, ...[oldTest, newTest].map((work) => said(atClock(`2026-12-${at}:00+09:00`, work)))]);
