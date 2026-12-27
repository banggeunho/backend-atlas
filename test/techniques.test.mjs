import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks, readTechniques } from '../src/content.mjs';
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

test('실제 데이터가 형식을 지킨다', () => {
  assert.deepEqual(checkTechniques(readTechniques('content'), readBooks('content')), []);
});
