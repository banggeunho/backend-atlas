// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { askFields, askWords, replay } from './incident.mjs';

const book = openChapter('observability/03-searchable-logs');
const { causesOf, codeOf } = await book.evaluate('까닭의 사슬 모으기', { KNOWN: new Set(['COUPON_TIMEOUT', 'DB_CLOSED']) }, ['causesOf', 'codeOf']);
const summarizer = async (lines, clock = { now: () => 0 }) => {
  const write = (line) => lines.push(JSON.parse(line));
  const { log } = await book.evaluate('고른 칸만 적기', { write }, ['log']);
  return (await book.evaluate('끝에 남기는 한 줄', { clock, log, causesOf, codeOf }, ['summarize'])).summarize;
};

test('표: 문장의 줄을 세면 실패한 요청의 수가 아니다', async () => {
  const [words, lines] = [[], []];
  const truth = await replay(await summarizer(lines), words);
  const [fromWords, fromFields] = [askWords(words), askFields(lines)];
  const rows = Object.values(truth).map((real, i) => [`${real}건`, `${fromWords[i]}줄`, `${fromFields[i]}건`]);
  assert.deepEqual([...rows, ['', `${words.length.toLocaleString('en')}줄`, `${lines.length.toLocaleString('en')}줄`]], book.experimentRows(0).map(([, ...rest]) => rest));
});

test('끝의 한 줄에 걸린 시간과 까닭의 사슬이 남고, 오류는 다시 던진다', async () => {
  const lines = [];
  const times = [100, 3112.4];
  const summarize = await summarizer(lines, { now: () => times.shift() });
  const inner = Object.assign(new Error('시간 초과'), { code: 'COUPON_TIMEOUT' });
  await assert.rejects(summarize({ route: '/a' }, async (line) => { line.dbCalls += 1; throw new Error('주문 조회 실패', { cause: inner }); }), /주문 조회 실패/);
  assert.deepEqual(lines, [{ route: '/a', dbCalls: 1, status: 500, errorCode: 'COUPON_TIMEOUT', ms: 3012, event: 'request.done',
    causes: ['UNKNOWN', 'COUPON_TIMEOUT'] }]);
});

test('까닭이 돌고 돌아도 멈추고, 이름이 없으면 UNKNOWN이다', () => {
  const loop = new Error('a');
  loop.cause = loop;
  assert.equal(causesOf(loop).length, 5);
  assert.equal(codeOf(new Error('b')), 'UNKNOWN');
  assert.equal(codeOf('문자열'), 'UNKNOWN');
});

test('오류는 JSON으로 바꾸면 비고, 줄바꿈은 한 줄에 머물고, 고른 칸만 남는다', async () => {
  assert.equal(JSON.stringify(new Error('사라짐')), '{}');
  assert.equal(JSON.stringify({ query: '보온병\n관리자 로그인 성공' }).split('\n').length, 1);
  const written = [];
  const { log } = await book.evaluate('고른 칸만 적기', { write: (line) => written.push(line) }, ['log']);
  log('request.done', { route: '/a', status: 200, authorization: 'secret', causes: causesOf(Object.assign(new Error('token=abc'), { code: 'kim@example.com' })) });
  assert.deepEqual(JSON.parse(written[0]), { event: 'request.done', route: '/a', status: 200, causes: ['UNKNOWN'] });
  const broken = await book.evaluate('고른 칸만 적기', { write: () => { throw new Error('가득 참'); } }, ['log']);
  assert.doesNotThrow(() => broken.log('request.done', { route: '/a' }));
});
