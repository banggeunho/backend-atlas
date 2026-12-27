import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matches } from '../src/client/technique-search.mjs';
import { readBooks, readTechniques } from '../src/content.mjs';
import { indexPage } from '../src/page.mjs';
import { techniquesPage } from '../src/technique-page.mjs';
import { checkTechniques } from '../src/techniques.mjs';

const books = [{ slug: 'network', title: '네트워크와 통신', chapters: [{ slug: '05-timeouts', number: 5, title: '왜 <전부> 멈출까' }] }];

const technique = (id, changes = {}) => ({
  id,
  name: `${id} 이름`,
  keywords: ['찾는 낱말'],
  original: `${id} original`,
  group: 'surge',
  when: `${id} 증상입니다.`,
  how: '캐시를 나눠 씁니다.',
  caution: '조심합니다.',
  chapters: [{ chapter: 'network/05-timeouts' }],
  related: [id === 'jitter' ? 'backoff' : 'jitter'],
  ...changes,
});

const sample = (changes) => ({
  groups: [{ id: 'surge', title: '몰림 막기', when: '요청이 몰릴 때' }],
  techniques: [technique('jitter', changes), technique('backoff')],
});

const problems = (changes) => checkTechniques(sample(changes), books);

test('형식을 지킨 기법은 문제가 없다', () => {
  assert.deepEqual(problems(), []);
});

test('빠진 칸을 칸마다 찾아낸다', () => {
  for (const key of ['name', 'original', 'keywords', 'when', 'how', 'caution', 'chapters', 'related', 'group', 'id']) {
    assert.ok(problems({ [key]: undefined }).length, key);
  }
});

test('없는 장과 없는 기법으로 거는 링크를 찾아낸다', () => {
  assert.deepEqual(problems({ chapters: [{ chapter: 'network/99-none' }] }), ['jitter 이름.chapters[0]: 없는 장 network/99-none']);
  assert.deepEqual(problems({ related: ['none'] }), ['jitter 이름: 없는 기법 none']);
  assert.deepEqual(problems({ related: ['jitter'] }), ['jitter 이름: 자기 자신을 함께 쓰는 기법으로 가리킴']);
});

test('준비 중인 장은 권 제목만 있으면 되고, 공개한 장과 함께 적지 못한다', () => {
  assert.deepEqual(problems({ chapters: [{ upcoming: 'Kafka' }] }), []);
  assert.equal(problems({ chapters: [{ upcoming: '' }] }).length, 1);
  assert.equal(problems({ chapters: [{ upcoming: 'Kafka', chapter: 'network/05-timeouts' }] }).length, 1);
});

test('겹치는 이름은 원어와 대소문자까지 견줘 찾아낸다', () => {
  assert.deepEqual(problems({ name: 'backoff 이름' }), ['두 항목의 이름이 같음: backoff 이름']);
  assert.deepEqual(problems({ original: 'Backoff Original' }), ['두 항목의 이름이 같음: backoff original']);
});

test('기법이 없는 묶음과 겹치는 id를 찾아낸다', () => {
  const data = sample();
  data.groups.push({ id: 'jitter', title: '빈 묶음', when: '비었을 때' });
  assert.deepEqual(checkTechniques(data, books), ['묶음 jitter: 기법이 없음', '두 항목의 id가 같음: jitter']);
});

test('공개한 장은 링크로, 공개하지 않은 장은 준비 중으로 보인다', () => {
  const html = techniquesPage(sample({ chapters: [{ chapter: 'network/05-timeouts' }, { upcoming: 'Kafka' }] }), { books });
  assert.match(html, /<a href="network\/05-timeouts\.html">네트워크와 통신 5장: 왜 &#60;전부&#62; 멈출까<\/a>/);
  assert.match(html, /<li><cite>Kafka<\/cite> <small>\(준비 중\)<\/small><\/li>/);
});

test('함께 쓰는 기법은 같은 쪽의 그 기법으로 이어진다', () => {
  const html = techniquesPage(sample(), { books });
  assert.match(html, /<a href="#backoff">backoff 이름<\/a>/);
  assert.match(html, /<details class="card" id="backoff"/);
});

test('스크립트가 없으면 목록은 모두 보이고 검색 칸만 숨는다', () => {
  const html = techniquesPage(sample(), { books });
  assert.doesNotMatch(html, /<(section|details)[^>]* hidden/);
  assert.match(html, /data-search hidden/);
});

test('용어 풀이는 첫 화면과 같은 깊이의 주소로 잇는다', () => {
  const glossary = [{ term: '캐시', aliases: ['캐시'], is: '뜻입니다.', chapter: 'network/05-timeouts' }];
  const html = techniquesPage(sample(), { glossary, books });
  assert.match(html, /<a class="term" href="glossary\.html#term-캐시"/);
  assert.match(html, /<a href="network\/05-timeouts\.html">네트워크와 통신 5장에서 자세히 보기<\/a>/);
});

test('준비 중인 권 제목에는 용어 풀이를 잇지 않는다', () => {
  const glossary = [{ term: 'Kafka', aliases: ['Kafka'], is: '뜻입니다.', chapter: 'network/05-timeouts' }];
  assert.doesNotMatch(techniquesPage(sample({ chapters: [{ upcoming: 'Kafka' }] }), { glossary, books }), /data-term/);
});

test('첫 화면에서 기법 모음으로 들어간다', () => {
  assert.match(indexPage(books), /<a href="techniques\.html">기법 모음<\/a>/);
});

test('한글, 원어, 증상의 글자로 찾는다', () => {
  const content = '이어 읽기 keyset pagination 목록의 뒤쪽 화면으로 갈수록 느려집니다.';
  for (const query of ['', '이어읽기', 'KEYSET', '뒤쪽 느려', 'key-set']) assert.ok(matches(content, query), query);
  assert.ok(!matches(content, '재시도'));
  assert.ok(!matches(content, '이어 재시도'));
});

test('입력하는 중인 한글 자모는 빼고 찾는다', () => {
  assert.ok(matches('지터 jitter', '지ㅌ'));
});

test('찾기용 낱말은 화면의 글이 아니라 속성에만 넣는다', () => {
  const html = techniquesPage(sample({ keywords: ['중복 "결제"'] }), { books });
  assert.match(html, /data-technique="[^"]*중복 &#34;결제&#34;"/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /중복/);
});

test('독자가 칠 법한 낱말로 실제 기법을 찾는다', () => {
  const html = techniquesPage(readTechniques('content'), { books: readBooks('content') });
  const cards = [...html.matchAll(/id="([^"]+)" data-technique="([^"]+)"/g)];
  const found = (query) => cards.filter(([, , content]) => matches(content, query)).map(([, id]) => id);
  const expected = {
    느려: ['keyset-pagination', 'precomputation', 'stale-while-revalidate', 'backpressure'],
    느린: ['keyset-pagination', 'precomputation', 'stale-while-revalidate', 'backpressure'],
    중복: ['idempotency-key', 'lease', 'bloom-filter'],
    페이지: ['keyset-pagination'],
    배포: ['expand-contract', 'canary-release'],
    타임아웃: ['deadline-propagation', 'circuit-breaker'],
    품절: ['conditional-update'],
    재시도: ['exponential-backoff', 'jitter', 'idempotency-key'],
    배압: ['backpressure'],
  };
  for (const [query, ids] of Object.entries(expected)) assert.deepEqual(ids.filter((id) => !found(query).includes(id)), [], query);
});

test('실제 데이터가 형식을 지킨다', () => {
  assert.deepEqual(checkTechniques(readTechniques('content'), readBooks('content')), []);
});
