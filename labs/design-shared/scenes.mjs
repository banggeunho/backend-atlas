// 기능을 하나씩 켤 때 함께 쓰는 DB의 연결이 몇 개나 필요한지 초당 요청과 쥐는 시간으로 셈한다. 값은 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/11-shared');
const LIMIT = 100;
const FEATURES = [
  ['주문과 결제', 200, 0.05, '필수'],
  ['상품과 목록', 600, 0.02, '필수'],
  ['알림 보내기', 300, 0.03, '미룸'],
  ['내려받기', 4, 6, '미룸'],
  ['검색에 넣기', 200, 0.05, '미룸'],
  ['판매자 통계', 10, 2.5, '미룸'],
];
const load = async () => (await book.evaluate('쥐고 있는 연결의 수', {}, ['held'])).held;
export const T1 = async () => {
  const held = await load();
  let sum = 0;
  return FEATURES.map(([name, perSecond, seconds]) => { const own = held(perSecond, seconds); sum += own; return [name, `${Math.round(own)}개`, `${Math.round(sum)}개`, sum > LIMIT ? '모자람' : `${Math.round(LIMIT - sum)}개 남음`]; });
};
export const T2 = async () => {
  const held = await load();
  const needs = (slow) => FEATURES.map(([name, perSecond, seconds, kind]) => ({ name, kind, own: held(perSecond, seconds * slow) }));
  const CAP = 40;
  return [1, 2, 3].map((slow) => {
    const list = needs(slow);
    const must = list.filter(({ kind }) => kind === '필수').reduce((sum, { own }) => sum + own, 0);
    const later = list.filter(({ kind }) => kind === '미룸').reduce((sum, { own }) => sum + own, 0);
    const say = (want) => (want <= LIMIT ? '됨' : '주문도 기다림');
    return [slow === 1 ? '평소' : `모두 ${slow}배 느려짐`, `${Math.round(must + later)}개`, say(must + later), say(must + Math.min(later, CAP))];
  });
};
