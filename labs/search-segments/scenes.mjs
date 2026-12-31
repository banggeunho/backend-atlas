// 넣은 상품이 검색에 보이는 때와, 고칠 때마다 남는 옛 문서를 실제로 본다.
import { setTimeout as sleep } from 'node:timers/promises';

const properties = { name: { type: 'text' }, number: { type: 'integer' } };
export const prepare = async (search) => {
  await search.create('live', { settings: { refresh_interval: '1s' }, properties });
  await search.create('batch', { settings: { refresh_interval: '-1' }, properties });
};
const found = async (search, index, number) => (await search.ids(index, { query: { term: { number } } })).length > 0;
const byId = async (search, index, number) => (await search.call('GET', `${index}/_doc/${number}`)).found;

// 넣자마자 번호로 꺼내고, 검색하고, 2초 뒤에 다시 검색한다
const once = async (search, index, number, suffix = '') => {
  await search.call('PUT', `${index}/_doc/${number}${suffix}`, { name: '새 상품', number });
  const now = [await byId(search, index, number), await found(search, index, number)];
  await sleep(2000);
  return [...now, await found(search, index, number)].map((ok) => (ok ? '나옴' : '안 나옴'));
};
export const T1 = async (search) => {
  await found(search, 'live', 0); // 검색이 없던 인덱스는 새로 고침을 쉰다
  const rows = [['1초마다 새로 고침', ...await once(search, 'live', 1)]];
  rows.push(['보일 때까지 기다려 답함', ...await once(search, 'live', 2, '?refresh=wait_for')]);
  rows.push(['새로 고침을 끔', ...await once(search, 'batch', 3)]);
  return rows;
};

// 상품 2,000개를 넣고 재고만 네 번 고친다. 고침은 옛 문서에 지움 표시를 하고 새로 넣는 일이다.
export const T2 = async (search) => {
  await search.create('stock', { settings: { refresh_interval: '-1' }, properties });
  const n = (value) => Number(value).toLocaleString('en-US');
  const rows = [];
  for (const round of [0, 1, 2, 3, 4]) {
    await search.load('stock', Array.from({ length: 2000 }, (_, id) => ({ id, name: `상품 ${id}`, number: round })), { size: 2000 });
    const segments = await search.call('GET', '_cat/segments/stock?format=json');
    const total = (key) => segments.reduce((sum, one) => sum + Number(one[key]), 0);
    rows.push([round === 0 ? '처음 넣음' : `${round}번 고침`, n(total('docs.count')), n(total('docs.deleted')), String(segments.length)]);
  }
  return rows;
};
