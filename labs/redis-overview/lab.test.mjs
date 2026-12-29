// 원고의 실험표와 계산을 읽어 실제 서버와 견준다. LAB_PRODUCT=redis로 다른 제품에서도 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/00-overview');

test('표: 같은 조회 코드가 다섯 상황에서 지나는 길', async () => {
  const lab = await startLab({ name: 'node-redis-overview', product, memory: 64 });
  try {
    const { seen, ttl, down } = await lab.run('redis-overview/scenes.mjs');
    console.log(product, JSON.stringify({ seen, ttl, down }));
    const rows = seen.map(({ name, commands, db, price }) => [name, Object.keys(commands).sort().join(', '), `${db}번`, price.toLocaleString('en-US')]);
    assert.ok(seen.every(({ commands }) => Object.values(commands).every((calls) => calls === 1)));
    assert.deepEqual([...rows, ['캐시 서버가 멈춤', 'GET, 답 없음', `${down.db}번`, down.ok ? '가격' : '오류']], book.experimentRows(0));
    assert.match(down.message, /timed out after 100ms waiting for a reply/);
    assert.ok(down.waited >= 95 && down.waited < 1_000, `기다린 시간 ${down.waited}`);
    assert.ok(ttl > 55 && ttl <= 60);
  } finally {
    lab.stop();
  }
});

test('그림: 히트율에 따른 평균은 왕복 1ms, DB 5ms의 계산과 같다', () => {
  const [trip, read] = [1, 5];
  const mean = (hit) => hit * trip + (1 - hit) * (trip + read + trip);
  const { rows } = book.figureOf('히트율이 얼마일 때부터 이득일까?');
  for (const { label, value } of rows.filter(({ label }) => label.startsWith('히트율'))) {
    assert.ok(Math.abs(mean(Number(label.match(/\d+/)[0]) / 100) - value) < 0.05, label);
  }
  assert.ok(mean(1 / 3) - read < 1e-9);
});
