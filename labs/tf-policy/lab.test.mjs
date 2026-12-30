// 표를 원고의 코드로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { decide, like, T1, T2 } from './scenes.mjs';

const book = openChapter('infra-code/10-policy');
test('표: 정책 조합 열 가지와 S3의 대상 네 가지', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('본문: 열 줄 가운데 거부된 것의 수와 까닭의 수', () => {
  const denied = T1().map(([, word]) => word).filter((word) => word !== '허용');
  assert.deepEqual([denied.length, new Set(denied).size], [7, 4]);
});
test('점은 글자 그대로 맞추고, 거부는 어디에 있어도 이긴다', () => {
  assert.equal(like('a.b', 'axb'), false);
  assert.equal(like('sqs:Send*', 'sqs:SendMessage'), true);
  const ask = { action: 'a', resource: 'r' };
  const allow = [{ effect: 'Allow', action: '*', resource: '*' }];
  const deny = [{ effect: 'Deny', action: 'a', resource: '*' }];
  for (const place of ['own', 'target', 'limit', 'org']) {
    assert.equal(decide({ own: allow, target: allow, limit: allow, org: allow, sameAccount: true, [place]: deny }, ask), '명시적 거부');
  }
});
test('큐가 역할의 이름으로 허용해도 한도가 열지 않으면 거부된다', () => {
  const ask = { action: 'a', resource: 'r' };
  const allow = [{ effect: 'Allow', action: 'a', resource: 'r' }];
  assert.equal(decide({ own: [], target: allow, limit: [], sameAccount: true }, ask), '한도 밖');
});
