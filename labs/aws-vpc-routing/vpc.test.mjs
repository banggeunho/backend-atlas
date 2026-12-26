import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSOCIATIONS, S3, TABLES, forwardedBytes, igwCommands, routerCommands, tableOf, withEndpoint } from './vpc.mjs';

test('연결하지 않은 서브넷은 기본 라우팅 테이블을 쓴다', () => {
  assert.equal(tableOf('app-c', ASSOCIATIONS), 'main');
  assert.equal(tableOf('app-a', ASSOCIATIONS), 'private-a');
});

test('엔드포인트 경로는 고른 테이블에만 들어간다', () => {
  const tables = withEndpoint(TABLES, ['private-a']);
  assert.equal(tables['private-a'][S3], 's3');
  assert.equal(tables['private-a']['0.0.0.0/0'], 'nat-a');
  assert.equal(tables['private-b'][S3], undefined);
});

test('서브넷마다 연결한 테이블로 가는 규칙을 만든다', () => {
  const commands = routerCommands({ tables: TABLES, associations: ASSOCIATIONS });
  const tableId = (host) => commands.find((c) => c.includes(`iif r-${host} `)).match(/lookup (\d+)/)[1];
  assert.equal(tableId('web'), tableId('nat-a'));
  assert.notEqual(tableId('app-a'), tableId('app-c'));
  const defaults = commands.filter((c) => c.includes('0.0.0.0/0') && c.endsWith(`table ${tableId('app-c')}`));
  assert.deepEqual(defaults, []);
  assert.ok(commands.includes(`ip route add blackhole 10.0.0.0/16 table ${tableId('app-a')}`));
});

test('인터넷 게이트웨이는 공인 IP가 없는 자원의 주소를 바꾸지 않는다', () => {
  const commands = igwCommands();
  assert.ok(commands.some((c) => c.includes('10.0.0.10')));
  assert.ok(!commands.some((c) => c.includes('10.0.0.11')));
  assert.match(commands.at(-1), /DROP$/);
});

test('첫 규칙이 센 바이트를 읽는다', () => {
  const listing = 'Chain FORWARD (policy ACCEPT 0 packets, 0 bytes)\n    pkts      bytes target\n      12     3456            all\n';
  assert.equal(forwardedBytes(listing), 3456);
});
