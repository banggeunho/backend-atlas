// PostgreSQL에서 두 표를 다시 얻고, 원고의 SQL이 인덱스를 쓰는지 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { open, tables } from './pg.mjs';

const book = openChapter('search/15-choose-engine');
let lab;
let seen;
before(async () => { lab = await open(); seen = await tables(lab); });
after(() => lab?.stop());

test('표: 살펴본 상품의 수', () => assert.deepEqual(book.experimentRows(0), seen.T1));
test('표: 방법마다 나오는 상품', () => assert.deepEqual(book.experimentRows(1), seen.T2));

test('원고의 SQL: 만든 인덱스로 가운데에 있는 말을 찾는다', () => {
  const [setup, select] = book.codeOf('가운데에 있는 말도 인덱스로 찾기').split('-- 이름 가운데에 있어도 찾는다');
  lab.sql('DROP EXTENSION pg_trgm CASCADE');
  // CONCURRENTLY는 트랜잭션 안에서 돌 수 없어 하나씩 보낸다
  setup.replace(/--.*\n/g, '').split(';').filter((one) => one.trim()).forEach((one) => lab.sql(one));
  assert.match(lab.sql(`SET enable_seqscan = off; SET enable_indexscan = off; EXPLAIN ${select}`), /product_trgm/);
  assert.equal(lab.sql(select).split('\n').length, 20);
});

test('원고의 코드: 필요한 것만 까닭으로 적는다', async () => {
  const { reasons } = await book.evaluate('옮길 까닭을 적어 보기', {}, ['reasons']);
  assert.deepEqual(reasons({}), []);
  assert.equal(reasons({ ranking: true, words: true, load: false }).length, 2);
});

test('글: <% 연산자는 기준을 0.3으로 낮춰야 표와 같다', () => {
  const found = (limit, words) => lab.sql(`${limit} SELECT id FROM small WHERE '${words}' <% name ORDER BY id`).split('\n').filter(Boolean).map(Number);
  assert.deepEqual([found('', '운동화'), found('', '아이뽄')], [[0, 2], []]);
  const low = 'SET pg_trgm.word_similarity_threshold = 0.3;';
  assert.deepEqual([found(low, '운동화'), found(low, '아이뽄')], [[0, 1, 2], [3]]);
});

test('글: 문자 분류가 C인 DB에서는 한글 조각이 나오지 않는다', () => {
  assert.notEqual(lab.sql("SELECT show_trgm('목도리')"), '{}');
  lab.sql("CREATE DATABASE plain TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER libc LOCALE 'C'");
  const inPlain = (text) => lab.inDb('psql', '-h', '127.0.0.1', '-U', 'postgres', '-XqAt', '-d', 'plain', '-c', text).trim();
  inPlain('CREATE EXTENSION pg_trgm');
  assert.equal(inPlain("SELECT show_trgm('목도리')"), '{}');
});
