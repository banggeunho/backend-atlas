// 오타를 봐주는 방법과 동의어의 방향에 따라 나오는 상품을 본다.
const TYPO = ['아이폰 케이스', '가죽 케이스', '흰 운동화', '면 바지', '은 반지', '야구 모자', '모카 원두', '유리컵', '유리병'];
const SHOES = ['가벼운 러닝화', '걷기 좋은 운동화', '방수 등산화'];
const RULES = {
  same: ['런닝화, 러닝화, 운동화'],
  directed: ['런닝화 => 러닝화', '운동화 => 운동화, 러닝화'],
};
export const prepare = async (search) => {
  await search.create('typo', { properties: { name: { type: 'text', analyzer: 'standard' } } });
  await search.load('typo', TYPO.map((name, id) => ({ id, name })));
  const filter = Object.fromEntries(Object.entries(RULES).map(([key, synonyms]) => [key, { type: 'synonym_graph', synonyms }]));
  const analyzer = Object.fromEntries(Object.keys(RULES).map((key) => [key, { type: 'custom', tokenizer: 'standard', filter: ['lowercase', key] }]));
  await search.create('shoes', { settings: { analysis: { filter, analyzer } }, properties: { name: { type: 'text', analyzer: 'standard' } } });
  await search.load('shoes', SHOES.map((name, id) => ({ id, name })));
};
export const find = async (search, index, query) => {
  const { hits } = await search.call('POST', `${index}/_search`, { query, sort: [{ _id: 'asc' }] });
  return hits.hits.map(({ _source }) => _source.name);
};
const show = (names) => (names.length === 0 ? '0건' : names.join(', '));
const match = (query, more = {}) => ({ match: { name: { query, operator: 'and', ...more } } });
export const T1 = async (search) => {
  const rows = [];
  for (const words of ['아이뽄 케이스', '운동하', '바지', '모자', '유리컵']) {
    const exact = await find(search, 'typo', match(words));
    const always = await find(search, 'typo', match(words, { fuzziness: 1 }));
    // 그대로 찾아 0건일 때만, 세 글자 단어부터 한 글자를 봐준다
    const careful = exact.length > 0 ? exact : await find(search, 'typo', match(words, { fuzziness: 'AUTO' }));
    rows.push([words, show(exact), show(always), show(careful)]);
  }
  return rows;
};
export const T2 = async (search) => {
  const rows = [];
  for (const words of ['런닝화', '러닝화', '운동화']) {
    const row = [words];
    for (const analyzer of ['standard', 'same', 'directed']) row.push(show(await find(search, 'shoes', match(words, { analyzer }))));
    rows.push(row);
  }
  return rows;
};
