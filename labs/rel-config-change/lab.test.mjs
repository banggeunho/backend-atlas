// 원고의 설정 코드를 서버 40대의 모형에 넣어 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { BAD, GOOD, TOTAL, WAYS, spread, trusting } from './model.mjs';

const book = openChapter('reliability/08-config-change');
const { makeSettings } = await book.evaluate('확인한 설정만 받아들이기', { URL }, ['makeSettings']);
const careful = () => makeSettings(JSON.stringify(GOOD), () => {});

test('표: 방법마다 실패한 요청', () => {
  const ways = [[WAYS.everyone, trusting], [WAYS.everyone, careful], [WAYS.slowly, careful]];
  const seen = ways.map(([way, server]) => Object.values(BAD).map((bad) => `${Math.round(spread(way, server, bad)).toLocaleString('en-US')}번`));
  assert.equal(TOTAL, 60_000);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen);
});

test('원고의 코드: 틀린 값은 버리고 알린다', () => {
  const told = [];
  const settings = makeSettings(JSON.stringify(GOOD), (why) => told.push(why));
  const wrong = [{ payUrl: 'pay' }, { payUrl: ['https://pay.example'] }, { payUrl: 'http://pay.example' }, { waitMs: '3000' }].map((part) => JSON.stringify({ ...GOOD, no: 42, ...part }));
  [BAD.broken, BAD.absurd, 'null', ...wrong].forEach(settings.take);
  assert.deepEqual(settings.get(), GOOD);
  assert.equal(told.length, 7);
  assert.throws(() => makeSettings(BAD.absurd, () => {}));
});

test('원고의 코드: 늦게 온 옛 번호는 버린다', () => {
  const settings = careful();
  settings.take(JSON.stringify({ ...GOOD, no: 42, waitMs: 2000 }));
  settings.take(JSON.stringify(GOOD));
  assert.equal(settings.get().waitMs, 2000);
  settings.take(JSON.stringify({ ...GOOD, no: 43 }));
  assert.equal(settings.get().waitMs, 3000);
});
