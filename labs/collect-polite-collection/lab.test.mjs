// 원고의 코드와 표를 그대로 실행해, 가짜 사이트가 센 수와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { isAllowed, rulesFor } from '../collect-common/robots.mjs';

const book = openChapter('data-collection/05-polite-collection');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-polite', dbMemory: 192, appMemory: 160 }); });
after(() => lab?.stop());
const run = (scene, ...args) => lab.run('collect-polite-collection/scenes.mjs', scene, ...args);
const number = (text) => Number(text.match(/\d+/)[0]);

test('표: robots.txt를 못 읽으면 한 번도 요청하지 않는다', async () => {
  const rows = (await run('robots')).map((counts) => counts.map((n) => `${n}번`));
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('표: 하나씩 보내면 상대의 고객이 기다리지 않는다', async () => {
  for (const [i, way] of ['none', 'greedy', 'polite'].entries()) {
    const seen = await run('load', way);
    console.log(way, seen);
    const [, most, wait] = book.experimentRows(1)[i];
    assert.equal(seen.most, number(most));
    assert.ok(Math.abs(seen.wait - number(wait)) <= number(wait) * 0.3, `${seen.wait} ≠ ${wait}`);
  }
});

test('시간 초과 뒤에 바로 보내면 상대에게는 여럿이다', async () => {
  assert.ok(await run('timeouts', 0) > 1);
  assert.equal(await run('timeouts', 600), 1);
});

test('한 번에 하나만 얻고, 멈추면 풀 때까지 아무도 얻지 못한다', async () => {
  assert.deepEqual(await run('stopped'), { together: 0, afterStop: 0, released: 1, late: 0 });
});

test('카드의 규칙 맞추기와 묶음 고르기가 RFC 9309와 같다', () => {
  const rules = rulesFor('User-agent: *\nDisallow: /shop/\nAllow: /shop/item/\nDisallow: /*?sort=\nDisallow: /end$', 'AtlasBot');
  const answers = ['/shop/cart', '/shop/item/7031', '/list?sort=price', '/end', '/ending'].map((path) => isAllowed(rules, path));
  assert.deepEqual(answers, [false, true, false, false, true]);
  const two = 'user-agent: atlasbot\ndisallow: /foo\n\nuser-agent: *\ndisallow: /\n\nuser-agent: AtlasBot\ndisallow: /baz';
  assert.deepEqual(['/foo', '/bar', '/baz'].map((path) => isAllowed(rulesFor(two, 'AtlasBot'), path)), [false, true, false]);
  assert.equal(isAllowed(rulesFor(two, 'Other'), '/bar'), false);
  const mixed = 'User-agent: AtlasBot\nSitemap: https://a.example/map.xml\nUser-agent: Other\nDisallow: /private/';
  assert.deepEqual(['AtlasBot', 'Other'].map((name) => isAllowed(rulesFor(mixed, name), '/%70rivate/x')), [false, false]);
  assert.equal(isAllowed(rulesFor('User-agent: *\nDisallow: /한글/', 'AtlasBot'), '/%ed%95%9c%EA%B8%80/1'), false);
  assert.equal(isAllowed(rulesFor('User-agent: *\nDisallow: /a%2Fb', 'AtlasBot'), '/a/b'), true);
  assert.equal(isAllowed([{ allow: false, path: '/a' }, { allow: true, path: '/a' }], '/a'), true);
});

test('쉬었다 다시 볼 답과 사람이 풀 답을 가른다', async () => {
  const { policyOf } = await book.evaluate('robots.txt의 답으로 정하기', {}, ['policyOf']);
  assert.deepEqual([200, 404, 401, 403, 400, 429, 503, null].map(policyOf), ['rules', 'all', 'stop', 'stop', 'wait', 'wait', 'wait', 'wait']);
});

test('느려지면 두 배로 쉬고 천천히 되돌린다', async () => {
  const { nextGap } = await book.evaluate('느려지면 더 쉬고, 천천히 되돌리기', {}, ['nextGap']);
  assert.equal(nextGap({ gap: 1000, took: 1000, usual: 200 }), 2000);
  assert.equal(nextGap({ gap: 2000, took: 200, usual: 200 }), 1800);
  assert.equal(nextGap({ gap: 1000, took: 200, usual: 200 }), 1000);
  assert.equal(nextGap({ gap: 500_000, took: 900, usual: 200 }), 600_000);
});
