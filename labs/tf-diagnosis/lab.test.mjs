// 표를 원고의 코드로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { causeOf, readDenial, T1, T2 } from './scenes.mjs';

test('표: 고장 여섯 가지가 멈추는 걸음과 까닭, 거부의 글 다섯 개', () => {
  const book = openChapter('infra-code/14-diagnosis');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('공식 문서에 있는 까닭의 이름을 모두 뽑는다', () => {
  for (const name of ['permissions boundary', 'service control policy', 'VPC endpoint policy', 'role trust policy', 'resource-based policy']) {
    assert.equal(readDenial(`because no ${name} allows the sqs:SendMessage action`).why, `no ${name}`);
  }
});
test('락의 글에 거부가 섞이면 권한이고, 끝난 자격은 단서가 없다', () => {
  assert.equal(causeOf('Error acquiring the state lock\napi error AccessDenied: Access Denied'), '권한');
  assert.equal(causeOf('Error acquiring the state lock\nLock Info: Who: kim'), '상태의 락');
  assert.equal(causeOf('api error ExpiredToken: The security token included in the request is expired'), '단서 없음');
});
