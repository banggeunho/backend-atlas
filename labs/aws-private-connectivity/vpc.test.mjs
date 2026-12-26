import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOSTS, answerFor, endpointRules, localRoutes, pathOf, peeringRoutes } from './vpc.mjs';

test('피어링 경로는 고른 쪽에만 상대의 범위로 생긴다', () => {
  assert.deepEqual(peeringRoutes('shop', 'stock', []), []);
  const [only] = peeringRoutes('shop', 'stock', ['stock']);
  assert.equal(only.ns, 'vpc-stock');
  assert.match(only.command, /10\.0\.0\.0\/16 via 169\.254\.1\.1 dev peer-shop/);
});

test('포인트의 서버 하나는 쇼핑몰 서버와 IP가 같고, 다른 하나는 쇼핑몰에 없는 IP다', () => {
  const shopIps = Object.values(HOSTS).filter(({ vpc }) => vpc === 'shop').map(({ ip }) => ip);
  assert.ok(shopIps.includes(HOSTS['point-api'].ip));
  assert.ok(!shopIps.includes(HOSTS['point-batch'].ip));
});

test('같은 IP의 서버가 없을 때, 범위를 버리는 경로가 피어링 경로보다 먼저다', () => {
  const metric = (command) => Number(command.match(/metric (\d+)/)[1]);
  const [peering] = peeringRoutes('shop', 'point', ['shop']);
  assert.match(peering.command, /replace 10\.0\.0\.0\/16 /);
  assert.ok(metric(localRoutes('shop')[0]) < metric(peering.command));
});

test('프라이빗 DNS는 엔드포인트가 있는 VPC에만 사설 IP로 답한다', () => {
  assert.equal(answerFor('shop', {}), '203.0.113.50');
  assert.equal(answerFor('shop', { privateDns: true }), '10.0.10.60');
  assert.equal(answerFor('stock', { privateDns: true }), '203.0.113.50');
});

test('직접 만든 영역은 연결한 VPC 모두에 사설 IP로 답한다', () => {
  assert.equal(answerFor('shop', { sharedZone: true }), '10.0.10.60');
  assert.equal(answerFor('stock', { sharedZone: true }), '10.0.10.60');
});

test('엔드포인트는 허용한 범위 말고는 버린다', () => {
  const rules = endpointRules(['10.0.0.0/16']);
  assert.ok(rules.some((r) => r.includes('-s 10.0.0.0/16') && r.endsWith('ACCEPT')));
  assert.match(rules.at(-1), /DROP$/);
});

test('서비스가 본 주소로 지난 길을 나눈다', () => {
  assert.equal(pathOf('203.0.113.6'), 'NAT');
  assert.equal(pathOf('169.254.8.1'), '엔드포인트');
});
