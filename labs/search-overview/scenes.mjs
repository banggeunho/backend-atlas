// “운동화”로 찾을 때 상품 다섯 개가 저마다 다른 자리에서 사라진다. 어느 자리인지 차례로 묻는다.
const NAMES = { 가: '하늘색 운동화', 나: '접는 운동화', 다: '모아운동화', 라: '겨울 운동화', 마: '아주 가볍고 바람이 잘 통하는 여름 산책용 운동화' };
const properties = { name: { type: 'text' }, price: { type: 'integer' }, selling: { type: 'boolean' } };

export const prepare = async (search) => {
  await search.create('shop', { settings: { refresh_interval: '-1' }, properties });
  const crowd = Array.from({ length: 40 }, (_, i) => ({ id: `other${i}`, name: '가벼운 흰 운동화', price: 9000, selling: true }));
  await search.load('shop', [
    ...crowd,
    { id: '다', name: NAMES.다, price: 9000, selling: true },
    { id: '라', name: NAMES.라, price: 9000, selling: false }, // DB에서는 다시 팔기 시작했다
    { id: '마', name: NAMES.마, price: 9000, selling: true },
  ]);
  // “나”는 가격이 틀려 묶음에서 빠지고, “가”는 넣었지만 아직 새로 고치지 않았다
  await search.call('POST', '_bulk', `${JSON.stringify({ index: { _index: 'shop', _id: '나' } })}\n${JSON.stringify({ name: NAMES.나, price: '문의', selling: true })}\n`);
  await search.call('PUT', `shop/_doc/${encodeURIComponent('가')}`, { name: NAMES.가, price: 9000, selling: true });
};
export const bringAll = async (search) => {
  const lines = Object.entries(NAMES).flatMap(([id, name]) => [{ index: { _index: 'shop', _id: id } }, { name, price: id === '나' ? '문의' : 9000, selling: true }]);
  await search.call('POST', '_bulk', lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  await search.call('POST', 'shop/_refresh');
};
const WORDS = { match: { name: '운동화' } };
const SELLING = { term: { selling: true } };
export const parts = (search) => {
  const has = async (id, must) => (await search.call('POST', 'shop/_count', { query: { bool: { filter: [{ ids: { values: [id] } }, ...must] } } })).count > 0;
  return {
    inEngine: async (id) => (await search.raw('GET', `shop/_doc/${encodeURIComponent(id)}`)).status === 200,
    visible: (id) => has(id, []),
    sameWord: (id) => has(id, [WORDS]),
    passes: (id) => has(id, [WORDS, SELLING]),
    onFirstPage: async (id) => (await search.ids('shop', { size: 20, query: { bool: { must: [WORDS], filter: [SELLING] } } })).includes(id),
  };
};
const LABEL = { inEngine: '엔진에 없음', visible: '아직 안 보임', sameWord: '단어가 다름', passes: '거르기에 걸림', onFirstPage: '뒤쪽에 있음' };
export const T1 = async (search) => {
  const checks = parts(search);
  const rows = [];
  for (const [id, name] of Object.entries(NAMES)) {
    let stop = '첫 쪽에 나옴';
    for (const [key, label] of Object.entries(LABEL)) {
      if (await checks[key](id)) continue;
      stop = label;
      break;
    }
    rows.push([name.length > 12 ? '이름이 긴 여름 운동화' : name, stop]);
  }
  return rows;
};
