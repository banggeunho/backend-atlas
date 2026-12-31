// 주문이 다섯 구간을 지나는 흐름을 1초 단위로 흉내 낸다. 14시에 한 곳을 고장 내고 14시 20분에 구간마다 어디까지 왔는지 읽는다.
import { clock, n } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/13-diagnosis');
const [START, BROKEN, NOW] = [13 * 3600, 14 * 3600, 14 * 3600 + 20 * 60];
const PER_SECOND = 10;
const DELAY = { log: 1, read: 1, window: 5, store: 2, screen: 5 };
/** 앞 구간이 어디까지 왔는지를 받아 이 구간이 어디까지 갔는지 돌려준다 */
const FAULTS = {
  '고장 없음': {},
  '옮기는 쪽이 멈춤': { log: 'stop' },
  '집계의 처리가 느려짐': { read: 'slow' },
  '한 갈래가 조용함': { window: 'stop' },
  '저장이 계속 실패함': { store: 'stop' },
  '화면의 캐시가 안 지워짐': { screen: 'stop' },
};
const walk = (fault) => {
  const marks = { source: START, log: START, read: START, window: START, store: START, screen: START };
  const names = Object.keys(DELAY);
  for (let now = START; now <= NOW; now += 1) {
    marks.source = now;
    names.forEach((name, index) => {
      const before = marks[index ? names[index - 1] : 'source'];
      const state = now >= BROKEN ? fault[name] : undefined;
      if (state === 'stop') return;
      const reach = Math.max(marks[name], before - DELAY[name]);
      marks[name] = state === 'slow' ? Math.min(reach, marks[name] + (now % 3 === 0 ? 1 : 0)) : reach;
    });
  }
  return marks;
};
const LABEL = { log: 'Kafka', read: '집계가 읽음', window: '창을 닫음', store: '저장', screen: '화면' };
const time = (seconds) => clock(seconds / 60);
export const T1 = async () => {
  const { slowest } = await book.evaluate('가장 크게 벌어진 구간 찾기', {}, ['slowest']);
  return Object.entries(FAULTS).map(([fault, how]) => {
    const marks = walk(how);
    const found = slowest(Object.entries(marks), 60);
    return [fault, ...['log', 'read', 'window', 'store', 'screen'].map((name) => time(marks[name])), found ? LABEL[found] : '없음'];
  });
};
export const T2 = async () => Object.entries(FAULTS).slice(1).map(([fault, how]) => {
  const marks = walk(how);
  const waiting = Math.max(0, marks.log - marks.read - DELAY.read) * PER_SECOND;
  return [fault, `${n(waiting)}건`, `${Math.round((NOW - marks.screen) / 60)}분`];
});
