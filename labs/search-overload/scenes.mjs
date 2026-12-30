// 검색 모양마다 살펴야 하는 것을 세고, 비싼 검색을 막으면 무엇이 거절되는지 본다.
import { seeded, arrivals, percentile } from '../cap-common/random.mjs';
import { serve } from '../cap-common/queue.mjs';
import { makeProducts } from '../search-common/products.mjs';

export const COUNT = 100_000;
const codeOf = (id) => ((id * 7919) % 1_000_003).toString(36);
export const prepare = async (search) => {
  await search.create('shop', { properties: { name: { type: 'text' }, code: { type: 'keyword' } } });
  await search.load('shop', makeProducts(COUNT).map(({ id, name }) => ({ id, name, code: codeOf(id) })), { size: 5000 });
};
export const SHAPES = {
  '단어 “운동화”': { match: { name: '운동화' } },
  '코드가 3k로 시작': { prefix: { code: '3k' } },
  '코드가 3k로 끝남': { wildcard: { code: '*3k' } },
  '상품마다 코드를 셈': { script: { script: "doc['code'].value.contains('3k')" } },
};
const n = (value) => value.toLocaleString('en-US');
export const ask = (search, query) => search.raw('POST', 'shop/_search', { size: 0, track_total_hits: true, query });
export const T1 = async (search) => {
  const codes = new Set(Array.from({ length: COUNT }, (_, id) => codeOf(id)));
  const starts = [...codes].filter((code) => code.startsWith('3k')).length;
  const work = ['단어 1개', `단어 ${n(starts)}개`, `단어 ${n(codes.size)}개`, `상품 ${n(COUNT)}개`];
  const found = [];
  for (const query of Object.values(SHAPES)) found.push(n((await ask(search, query)).body.hits.total.value));
  await search.call('PUT', '_cluster/settings', { persistent: { 'search.allow_expensive_queries': false } });
  const rows = [];
  for (const [i, [label, query]] of Object.entries(SHAPES).entries()) {
    const { status } = await ask(search, query);
    rows.push([label, work[i], found[i], status === 200 ? '나옴' : `거절 ${status}`]);
  }
  await search.call('PUT', '_cluster/settings', { persistent: { 'search.allow_expensive_queries': null } });
  return rows;
};

// 자리 넷이 온 차례로 검색을 맡는 모형. 보통 검색은 5밀리초, 비싼 검색은 4초가 걸린다.
const PLACES = 4;
const jobs = () => {
  const random = seeded(10);
  return {
    normal: arrivals(random, 200, 60).map((arrive) => ({ arrive, work: 0.005 })),
    heavy: arrivals(random, 1.5, 60).map((arrive) => ({ arrive, work: 4, heavy: true })),
  };
};
const mixed = ({ normal, heavy }, change = (job) => job) => {
  const all = [...normal, ...heavy.map(change)].sort((a, b) => a.arrive - b.arrive);
  return serve(all, PLACES).map((done, i) => ({ ...done, heavy: all[i].heavy })).filter((one) => !one.heavy);
};
// 비싼 검색은 자리 하나만 쓰고, 그 자리가 차 있으면 바로 거절한다
export const oneAtATime = (heavy) => {
  let free = 0;
  return heavy.filter(({ arrive, work }) => {
    if (arrive < free) return false;
    free = arrive + work;
    return true;
  });
};
const row = (label, done, heavyDone) => {
  const totals = done.map(({ total }) => total);
  const show = (seconds) => (seconds < 1 ? `${Math.round(seconds * 1000)}ms` : `${seconds.toFixed(1)}초`);
  return [label, show(percentile(totals, 50)), show(percentile(totals, 99)), heavyDone];
};
export const T2 = async () => {
  const all = jobs();
  const kept = oneAtATime(all.heavy);
  return [
    row('그냥 받음', mixed(all), `${all.heavy.length}개`),
    row('1초 넘으면 그만둠', mixed(all, (job) => ({ ...job, work: 1 })), '0개'),
    row('비싼 것은 한 번에 하나', mixed({ ...all, heavy: kept }), `${kept.length}개`),
    row('비싼 것을 못 하게', mixed({ ...all, heavy: [] }), '0개'),
  ];
};
