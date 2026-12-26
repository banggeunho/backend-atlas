import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DENY, countedPackets, stateful, stateless, toCommands } from './firewall.mjs';

const only = (rules, text) => rules.filter((rule) => rule.includes(text));

test('상태를 기억하는 필터에는 응답 방향의 포트 규칙이 없다', () => {
  const rules = stateful();
  assert.equal(only(rules, '-s 10.0.30.10').length, 0);
  assert.equal(only(rules, 'ESTABLISHED').length, 1);
});

test('허용을 모두 지워도 이미 기억한 연결의 규칙은 남는다', () => {
  assert.deepEqual(only(stateful([]), 'NEW'), []);
  assert.equal(only(stateful([]), 'ESTABLISHED').length, 1);
});

test('상태를 기억하지 않는 필터는 응답의 목적지 포트를 따로 허용한다', () => {
  const rules = stateless('1024:65535');
  assert.equal(only(rules, 'conntrack').length, 0);
  assert.equal(only(rules, '-s 10.0.30.10 -d 10.0.10.10 -p tcp --dport 1024:65535').length, 1);
});

test('맞는 규칙이 없으면 버리도록 먼저 정한다', () => {
  assert.deepEqual(toCommands([]), ['iptables -F FORWARD', 'iptables -P FORWARD DROP']);
});

test('거부 규칙은 맨 앞에 넣는다', () => {
  assert.match(DENY, /^-I FORWARD .* -j DROP$/);
});

test('첫 규칙이 센 패킷 수를 읽는다', () => {
  assert.equal(countedPackets('Chain INPUT (policy ACCEPT 0 packets, 0 bytes)\n pkts bytes target\n   7  420   tcp\n'), 7);
});
