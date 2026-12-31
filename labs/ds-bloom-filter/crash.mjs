// 적립과 처리 기록은 DB에서 함께 저장된다. 필터는 DB 밖에 있어 그사이에 죽거나 거절되면 어긋난다.
import { createFilter } from './book-code.mjs';

const EVENT = 'evt-75';
const create = () => ({ filter: createFilter(1024, 7), record: new Set(), credits: 0, full: false });
const toFilter = (state) => { if (!state.full) state.filter.add(EVENT); };
const toDb = (state) => { state.record.add(EVENT); state.credits += 1; };

// 첫 번째 배달이 어디까지 저장하고 끝났는지
const FIRST = {
  filterThenCrash: (state) => toFilter(state),
  dbThenCrash: (state) => toDb(state),
  filterFull: (state) => { state.full = true; toDb(state); toFilter(state); },
};
const isDuplicate = {
  filterOnly: ({ filter }) => filter.maybeHas(EVENT),
  record: ({ record }) => record.has(EVENT),
};

// 큐가 같은 이벤트를 다시 줬을 때 필터의 답과, 끝난 뒤의 적립 횟수
export const redeliver = (first, judge) => {
  const state = create();
  FIRST[first](state);
  const answer = state.filter.maybeHas(EVENT) ? '있다' : '없다';
  if (!isDuplicate[judge](state)) toDb(state);
  return { answer, credits: state.credits };
};
