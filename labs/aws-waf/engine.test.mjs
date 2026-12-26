import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRateLimiter, evaluate, rateRule } from './engine.mjs';
import { BODY_LIMIT, BODY_RULESETS, IP_KEYS, RULESETS, XSS_LABEL } from './rulesets.mjs';
import { send, startApp, startWaf, stop } from './servers.mjs';

const rule = (name, priority, action, extra = {}) => ({ name, priority, action, match: () => true, ...extra });
const post = (path) => ({ method: 'POST', path, body: '<iframe></iframe>', headers: {} });

test('숫자가 작은 규칙부터 평가하고 BLOCK에서 멈춘다', () => {
  const result = evaluate([rule('late', 2, 'COUNT'), rule('first', 1, 'BLOCK')], {});
  assert.equal(result.rule, 'first');
  assert.deepEqual(result.counted, []);
});

test('ALLOW도 뒤 규칙을 보지 않는다', () => {
  const result = evaluate([rule('allow', 1, 'ALLOW'), rule('block', 2, 'BLOCK')], {});
  assert.equal(result.action, 'ALLOW');
});

test('COUNT는 평가를 이어 가고 끝까지 가면 기본 동작을 쓴다', () => {
  const result = evaluate([rule('count', 1, 'COUNT')], {});
  assert.deepEqual(result.counted, ['count']);
  assert.equal(result.rule, 'Default_Action');
});

test('레이블은 뒤에 있는 규칙만 볼 수 있다', () => {
  const reader = (priority) => rule('reader', priority, 'BLOCK', { match: (_, labels) => labels.has('x') });
  const writer = rule('writer', 5, 'COUNT', { labels: ['x'] });
  assert.equal(evaluate([writer, reader(9)], {}).action, 'BLOCK');
  assert.equal(evaluate([writer, reader(1)], {}).action, 'ALLOW');
});

test('재차단 규칙은 리뷰 경로만 통과시킨다', () => {
  const { rules } = RULESETS[3];
  assert.equal(evaluate(rules, post('/api/reviews')).action, 'ALLOW');
  assert.equal(evaluate(rules, post('/api/profile')).action, 'BLOCK');
  assert.ok(evaluate(rules, post('/api/profile')).labels.has(XSS_LABEL));
});

test('평가 구간이 지나면 다시 통과한다', () => {
  let at = 0;
  const over = createRateLimiter({ limit: 2, windowMs: 1000, now: () => at });
  assert.deepEqual([over('a'), over('a'), over('a'), over('b')], [false, false, true, false]);
  at = 1000;
  assert.equal(over('a'), false);
});

test('전달된 IP 헤더가 없으면 속도 규칙을 적용하지 않는다', () => {
  const limiter = createRateLimiter({ limit: 0, windowMs: 1000 });
  const limited = rateRule({ name: 'r', priority: 1, keyOf: IP_KEYS[1].keyOf, limiter });
  assert.equal(limited.match({ headers: {} }), false);
});

const sized = (path, bodyBytes, body = '') => ({ path, bodyBytes, body });

test('한도 초과 차단은 정확히 한도까지는 통과시킨다', () => {
  const { rules } = BODY_RULESETS[3];
  assert.equal(evaluate(rules, sized('/api/reviews', BODY_LIMIT)).action, 'ALLOW');
  assert.equal(evaluate(rules, sized('/api/reviews', BODY_LIMIT + 1)).rule, 'body-over-limit');
});

test('크기 규칙을 COUNT로만 바꾸면 리뷰 밖도 열리고, 재차단 규칙이 다시 막는다', () => {
  const profile = sized('/api/profile', 12 * 1024);
  assert.equal(evaluate(BODY_RULESETS[1].rules, profile).action, 'ALLOW');
  assert.equal(evaluate(BODY_RULESETS[2].rules, profile).rule, 'size-outside-reviews');
  assert.equal(evaluate(BODY_RULESETS[2].rules, sized('/api/reviews', 12 * 1024)).action, 'ALLOW');
});

test('검사 한도 밖의 내용은 규칙이 보지 못한 채 서버로 간다', async () => {
  const app = await startApp();
  const waf = await startWaf({ upstreamPort: app.port, bodyLimit: 8, rules: () => RULESETS[0].rules });
  const body = 'aaaaaaaa<iframe></iframe>';
  const { status } = await send({ port: waf.port, method: 'POST', path: '/api/profile', body });
  stop(waf, app);
  assert.equal(status, 200);
  assert.equal(app.received[0].bytes, body.length);
});

test('경로 조건은 쿼리 문자열을 빼고 비교한다', async () => {
  const app = await startApp();
  const waf = await startWaf({ upstreamPort: app.port, rules: () => RULESETS[3].rules });
  const { status } = await send({ port: waf.port, method: 'POST', path: '/api/reviews?page=1', body: '<iframe></iframe>' });
  stop(waf, app);
  assert.equal(status, 200);
  assert.equal(app.received[0].url, '/api/reviews?page=1');
});
