import assert from 'node:assert/strict';
import { test } from 'node:test';
import { edgeTtl } from './ttl.mjs';

const POLICY = { min: 0, default: 86400, max: 31536000 };
const cases = [
  ['헤더가 없으면 기본 TTL', {}, POLICY, 86400],
  ['헤더가 없고 최소가 더 크면 최소 TTL', {}, { ...POLICY, min: 90000 }, 90000],
  ['범위 안이면 오리진 값', { age: 60 }, POLICY, 60],
  ['최소보다 짧으면 최소 TTL', { age: 5 }, { ...POLICY, min: 30 }, 30],
  ['최대보다 길면 최대 TTL', { age: 3600 }, { ...POLICY, max: 600 }, 600],
  ['최소가 0이면 private를 따름', { noStore: true }, POLICY, 0],
  ['최소가 0보다 크면 private여도 저장', { noStore: true }, { ...POLICY, min: 1 }, 1],
];

for (const [name, origin, policy, expected] of cases) {
  test(name, () => assert.equal(edgeTtl(origin, policy), expected));
}
