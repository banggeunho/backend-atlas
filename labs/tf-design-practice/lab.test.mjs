// 표를 원고의 코드와 진짜 Terraform으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { design, missed, T1, T2 } from './scenes.mjs';

const book = openChapter('infra-code/15-design-practice');
test('표: 심은 실수마다 물음 하나가 걸리고, 상태를 함께 쓰면 한국 큐가 지워진다', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
  assert.equal(new Set(T1().map(([, question]) => question)).size, 7);
});
test('처음 보는 답도 걸린다', () => {
  assert.deepEqual(missed({ ...design, trust: 'environment:prod-kr' }), ['맡을 쪽을 좁혔나']);
  assert.deepEqual(missed({ ...design, password: '비밀 저장소에서 data로 읽음' }), ['비밀이 안 남나']);
});
