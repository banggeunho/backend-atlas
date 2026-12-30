// 앞 장들의 원고 코드를 모아 상품 화면과 주문의 길을 만든다. 표의 "방어 전"과 "방어 뒤"가 이 둘이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const load = (chapter, title, names, scope = {}) => openChapter(`reliability/${chapter}`).evaluate(title, scope, names);
const { makeBreaker } = await load('03-breaker', '막고 시험하고 다시 푸는 차단기', ['makeBreaker']);
const { makeLimit } = await load('04-bulkhead', '상대마다 자리 정하기', ['makeLimit']);
const { openPage } = await load('05-degrade', '없어도 되는 칸을 가려 부르기', ['openPage']);
const { canOrder } = await load('05-degrade', '모를 때 주문을 받을지 정하기', ['canOrder']);
const { takeFresh } = await load('11-recovery', '오래 기다린 요청을 버리기', ['takeFresh']);

const again = async (tries, work) => {
  try {
    return await work();
  } catch (error) {
    if (tries === 1) throw error;
    return again(tries - 1, work);
  }
};

// 상대를 차례로 부르고 하나라도 없으면 실패한다.
export const plain = ({ waitMs = Infinity, tries = 1 } = {}) => (world) => {
  const ask = (name) => again(tries, () => world[name](waitMs));
  return {
    view: async () => { await ask('db'); await ask('recommend'); return 'full'; },
    order: async () => { await ask('stock'); await ask('db'); await ask('pay'); return '완료'; },
  };
};

const RULES = { recommend: [15, 300], stock: [10, 500], pay: [60, 2_000], db: [30, 1_000] };
// 재고는 상품의 열에 아홉이 넉넉하다고 놓는다.
const seenStock = (id) => ({ count: id % 10 === 0 ? 2 : 200, at: 0 });

export const guarded = (makeCaller, takeOrder, NOT_SENT, UNKNOWN) => (world, clock) => {
  const breaker = () => makeBreaker({ size: 20, limit: 0.5, rest: 10_000, trials: 3, now: clock.now });
  const caller = ([most, waitMs]) => makeCaller({ limit: makeLimit(most), breaker: breaker(), waitMs });
  const callers = Object.fromEntries(Object.entries(RULES).map(([name, rule]) => [name, caller(rule)]));
  const isMissing = (answer) => answer === NOT_SENT || answer === UNKNOWN;
  const call = (name) => callers[name](world[name]);
  const must = async (name) => {
    const answer = await call(name);
    if (isMissing(answer)) throw new Error(`${name} 없음`);
    return answer;
  };
  const lastPage = async () => { const answer = await call('db'); return isMissing(answer) ? '마지막 값' : answer; };
  const hold = async (id) => (isMissing(await call('stock')) ? canOrder(seenStock(id), 1, 0) === 'take' : true);
  return {
    pick: (line, now) => takeFresh(line, now, 1_000),
    view: async () => openPage([{ name: 'product', need: true, load: lastPage }, { name: 'recommend', need: false, load: () => must('recommend') }]),
    order: async (id) => {
      const pay = async () => { const answer = await call('pay'); return isMissing(answer) ? answer : 'approved'; };
      // 주문은 모두 처음 온 것이고, 나중에 결제해도 되는 것이라고 놓는다.
      const begin = async () => { await must('db'); return null; };
      const state = await takeOrder(id, { hold, begin, pay, canWait: () => true, save: () => must('db') });
      if (state === '잠시 뒤에' || state === '취소') throw new Error(state);
      return state;
    },
  };
};
