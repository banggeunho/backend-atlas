import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from './judge.mjs';

const miss = (status) => ({ status, cache: 'MISS' });

const CASES = [
  ['이름을 못 찾으면 DNS 실패', { error: 'ENOTFOUND' }, 'DNS 실패'],
  ['연결이 거절되면 연결 실패', { error: 'ECONNREFUSED' }, '연결 실패'],
  ['응답은 받았는데 엣지 로그가 없으면 모름', { status: '200' }, '알 수 없음'],
  ['캐시 히트는 엣지', { status: '200', edge: { status: '200', cache: 'HIT' } }, '엣지 캐시'],
  ['LB 로그가 없는 403은 엣지', { status: '403', edge: miss('403') }, '엣지'],
  ['LB는 499인데 사용자는 504면 엣지', { status: '504', edge: miss('504'), lb: { status: '499', target: '-' } }, '엣지'],
  ['대상 상태 코드가 없는 504는 LB', { status: '504', edge: miss('504'), lb: { status: '504', target: '-' } }, 'LB'],
  ['대상도 502면 서버', { status: '502', edge: miss('502'), lb: { status: '502', target: '502' } }, '서버'],
];

for (const [name, evidence, expected] of CASES) {
  test(name, () => assert.equal(judge(evidence), expected));
}
