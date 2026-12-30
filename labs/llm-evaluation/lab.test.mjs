// 두 표를 다시 셈하고, 원고의 채점과 종류별 견주기를 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { NEW, OLD, overall, T1, T2 } from './scenes.mjs';

const book = openChapter('llm/12-evaluation');

test('표: 종류마다 맞은 비율', () => { assert.deepEqual(book.experimentRows(0), T1()); assert.ok(overall(NEW) > overall(OLD)); });
test('표: 질문의 수와 알아챈 비율', () => assert.deepEqual(book.experimentRows(1), T2()));

test('원고의 코드: 빠진 말, 나온 말, 근거를 본다', async () => {
  const { grade } = await book.evaluate('코드로 매기기', {}, ['grade']);
  const item = { must: ['7일'], never: ['30일'], source: 'shoes' };
  const ask = (text, ...ids) => grade(item, { text, quotes: ids.map((id) => ({ id })) });
  assert.equal(ask('7일 안에 됩니다', 'shoes').ok, true);
  assert.deepEqual(ask('됩니다', 'shoes').lost, ['7일']);
  assert.deepEqual(ask('7일, 불량은 30일', 'shoes').said, ['30일']);
  assert.equal(ask('7일 안에 됩니다', 'clothes').ok, false);
  const unknown = { must: [], never: ['일 안에'], source: null };
  assert.equal(grade(unknown, { text: '도움말에 없는 내용입니다', quotes: [] }).ok, true);
  assert.equal(grade(unknown, { text: '모릅니다', quotes: [{ id: 'shoes' }] }).ok, false);
});

test('원고의 코드: 전체가 올라도 나빠진 종류를 찾는다', async () => {
  const { worse } = await book.evaluate('나빠진 종류 찾기', {}, ['worse']);
  const rows = Object.keys(OLD).flatMap((kind) => Array.from({ length: 100 }, (_, i) => ({ kind, before: i < OLD[kind] * 100, after: i < NEW[kind] * 100 })));
  const plan = { 환불: 100, 배송: 100, 규정: 100, 기타: 100 };
  const kinds = (...args) => worse(...args).map(({ kind }) => kind);
  assert.deepEqual(worse(rows, plan), [{ kind: '배송', count: 100, drop: 8, full: true }]);
  assert.deepEqual(kinds(rows, plan, 0.08), [], '딱 그만큼은 넘은 것이 아니다');
  assert.deepEqual(kinds(rows.filter(({ kind }) => kind !== '규정'), plan, 0.1), ['규정'], '통째로 빠진 종류도 멈춘다');
  assert.deepEqual(kinds([...rows, rows[0]], plan, 0.1), ['환불'], '두 번 저장된 것도 멈춘다');
  assert.deepEqual(kinds(rows.map((row, i) => (i ? row : { kind: row.kind, after: true })), plan, 0.1), ['환불'], '한쪽만 매긴 것도 멈춘다');
});
