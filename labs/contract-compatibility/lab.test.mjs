// 표를 다시 얻고, 원고의 코드가 두 칸을 같게 주고 옛 판을 빠짐없이 세는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

const book = openChapter('api-contract/11-compatibility');

test('표: 옛 앱에 보낸 바뀐 답', () => assert.deepEqual(book.experimentRows(0), T1()));

test('원고의 코드: 두 칸의 값이 같고, 헤더의 모양이 표준과 같다', async () => {
  const { orderView, goodbye } = await book.evaluate('함께 주고, 닫을 날을 알리기', {}, ['orderView', 'goodbye']);
  const seen = orderView({ id: 'o1', amount: 10000, currency: 'KRW', secret: 1 });
  assert.deepEqual(seen, { id: 'o1', amount: 10000, currency: 'KRW', total: 10000 });
  // RFC 9745의 보기와 같은 순간이다.
  assert.deepEqual(goodbye({ since: '2023-06-30T23:59:59Z', until: '2024-06-30T23:59:59Z', guide: 'https://api.shop.example/move' }), {
    Deprecation: '@1688169599', Sunset: 'Sun, 30 Jun 2024 23:59:59 GMT', Link: '<https://api.shop.example/move>; rel="deprecation"',
  });
});

test('원고의 코드: 모르는 앱과 판을 알리지 않은 요청도 옛것으로 센다', async () => {
  const { stillOld } = await book.evaluate('옛 판의 요청 세기', {}, ['stillOld']);
  const calls = [{ app: 'ios', build: 41 }, { app: 'ios', build: 42 }, { app: 'partner', build: 9 }, { app: 'ios' }];
  assert.deepEqual([...stillOld(calls, { ios: 42 })], [['ios', 2], ['partner', 1]]);
});
