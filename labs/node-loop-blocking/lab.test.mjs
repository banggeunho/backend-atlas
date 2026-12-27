import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatalog } from './catalog.mjs';
import { isProductCode, RISKY, SAFE } from './codes.mjs';
import { startEvidence } from './evidence.mjs';
import { page, split, whole } from './feed.mjs';
import { startPricer } from './pricer.mjs';
import { pause, percentile, sendEvery } from './stats.mjs';

const allTexts = (letters, length) => (length === 0 ? [''] : allTexts(letters, length - 1).flatMap((text) => letters.map((letter) => text + letter)));

test('두 정규식은 짧은 문자열 모두에서 결과가 같다', () => {
  for (let length = 0; length <= 7; length += 1) {
    for (const text of allTexts(['A', '7', '-', '!'], length)) assert.equal(SAFE.test(text), RISKY.test(text), text);
  }
});

test('길이 한도를 넘으면 정규식을 돌리지 않고 거절한다', () => {
  assert.equal(isProductCode('NIT-2041-BK'), true);
  assert.equal(isProductCode('A'.repeat(41)), false);
  assert.equal(isProductCode(''), false);
  assert.equal(isProductCode(undefined), false);
});

test('어디에서 어떻게 계산하든 목록은 같다', async () => {
  const catalog = createCatalog();
  const expected = whole(catalog);
  const pricer = await startPricer();
  try {
    assert.equal(await split(catalog), expected);
    assert.equal(Buffer.from(await pricer.ask({})).toString(), expected);
    assert.equal(Buffer.from(await pricer.ask({ products: catalog.products })).toString(), expected);
    assert.deepEqual(JSON.parse(page(catalog)), JSON.parse(expected).slice(0, 50));
  } finally {
    await pricer.stop();
  }
});

const script = (onMessage) =>
  new URL(`data:text/javascript,${encodeURIComponent(`import { parentPort } from 'node:worker_threads'; parentPort.on('message', () => { ${onMessage} }); parentPort.postMessage('ready');`)}`);

test('워커가 예외로 끝나면 기다리던 요청과 뒤에 온 요청을 같은 오류로 거절한다', { timeout: 5_000 }, async () => {
  const pricer = await startPricer(script("throw new Error('계산 실패')"));
  await assert.rejects(pricer.ask({}), /계산 실패/);
  await assert.rejects(pricer.ask({}), /계산 실패/);
});

test('워커가 오류 없이 끝나도 요청을 거절한다', { timeout: 5_000 }, async () => {
  const pricer = await startPricer(script('process.exit(0)'));
  await assert.rejects(pricer.ask({}), /워커가 끝남/);
  await assert.rejects(pricer.ask({}), /워커가 끝남/);
});

test('빈 목록도 올바른 JSON이다', async () => {
  assert.equal(await split({ products: [], promotions: [] }), '[]');
});

test('백분위수는 정렬한 자리의 값이다', () => {
  assert.equal(percentile(Array.from({ length: 100 }, (_, i) => 100 - i), 95), 95);
  assert.throws(() => percentile([], 95), /잰 값이 없음/);
});

test('앞 요청이 끝나지 않아도 정한 간격으로 보낸다', async () => {
  let clock = 0;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const running = sendEvery({ intervalMs: 10, durationMs: 30, send: () => gate, now: () => clock, wait: async (ms) => void (clock += ms) });
  release('done');
  assert.deepEqual(await running, ['done', 'done', 'done']);
});

test('한 번 막히면 평균보다 최댓값이 크게 는다', async () => {
  const finish = startEvidence();
  await pause(500);
  const until = performance.now() + 200;
  while (performance.now() < until);
  await pause(300);
  const evidence = finish();
  assert.ok(evidence.delayMaxMs > 150, `${evidence.delayMaxMs}`);
  assert.ok(evidence.delayMeanMs < 40, `${evidence.delayMeanMs}`);
});
