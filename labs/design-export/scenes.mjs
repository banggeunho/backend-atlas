// 주문 내려받기를 바로 줄 때와 접수할 때를 견준다. 1초에 읽는 줄, 줄의 크기, 연결의 시간 제한은 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/08-export');
const [ROWS_PER_SECOND, ROW_BYTES, LIMIT, CHUNK] = [10_000, 1_000, 60, 5_000];
const time = (seconds) => (seconds < 1 ? '1초 안' : seconds < 120 ? `${Math.round(seconds)}초` : `${Math.round(seconds / 60)}분`);
const mega = (rows) => `${Math.max(1, Math.round((rows * ROW_BYTES) / 1e6)).toLocaleString('en-US')}MB`;
export const T1 = async () => [['하루 (2천 줄)', 2e3], ['한 달 (6만 줄)', 6e4], ['1년 (70만 줄)', 7e5], ['큰 판매자의 1년 (500만 줄)', 5e6]].map(([name, rows]) => {
  const seconds = rows / ROWS_PER_SECOND;
  return [name, time(seconds), seconds > LIMIT ? '60초에 끊김' : '받음', mega(rows), mega(Math.min(rows, CHUNK))];
});
/** 월요일 9시에 판매자 200명이 같은 단추를 여러 번 누른다. 일꾼은 넷이고 하나를 만드는 데 6초다 */
export const T2 = async () => {
  const { jobKey } = await book.evaluate('같은 내려받기인지 보는 이름', {}, ['jobKey']);
  const clicks = Array.from({ length: 600 }, (_, index) => ({ seller: index % 200, from: '2026-12-01', to: '2026-12-31', at: index }));
  const finish = (jobs) => (Math.ceil(jobs / 4) * 6);
  const merged = new Set(clicks.map(jobKey)).size;
  return [['누를 때마다 만들기', clicks.length], ['같은 것은 하나로', merged]].map(([name, jobs]) => [name, `${jobs}개`, time(finish(jobs))]);
};
const table = Array.from({ length: 23 }, (_, index) => ({ id: index * 3 + 1 }));
/** 조각을 만들다 두 번 꺼져도 빠지거나 겹치는 줄이 없는지 본다 */
export const resumed = async () => {
  const saved = { last: 0, parts: [] };
  let steps = 0;
  const deps = {
    read: async (after) => table.filter(({ id }) => id > after).slice(0, 5),
    store: async (part, last) => { steps += 1; if (steps === 2 || steps === 4) throw new Error('꺼짐'); saved.parts.push(part); saved.last = last; },
  };
  const { build } = await book.evaluate('조각으로 나눠 만들고 이어서 하기', deps, ['build']);
  for (let tries = 0; tries < 3; tries += 1) try { await build(saved); break; } catch { /* 다음 일꾼이 이어서 한다 */ }
  return saved.parts.flat().map(({ id }) => id);
};
export const every = table.map(({ id }) => id);
