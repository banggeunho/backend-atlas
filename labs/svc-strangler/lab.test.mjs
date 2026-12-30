// 표를 다시 얻고, 갈림길이 늘 같은 쪽을 고르는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { bucket, goesNew, T1, T2 } from './scenes.mjs';

const book = openChapter('service-evolution/10-strangler');
const shops = Array.from({ length: 1000 }, (_, i) => i + 1);
test('표: 나누는 방법과 왔다 갔다 한 가게', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 되돌릴 때 옛 DB에 없는 것', () => assert.deepEqual(book.experimentRows(1), T2()));
test('비율을 올려도 이미 옮긴 가게는 돌아오지 않는다', () => {
  assert.ok(shops.every((shop) => bucket(shop) >= 0 && bucket(shop) < 100));
  assert.ok(shops.filter((shop) => goesNew(shop, 10)).every((shop) => goesNew(shop, 50)));
  assert.equal(shops.filter((shop) => goesNew(shop, 0)).length, 0);
  assert.equal(shops.filter((shop) => goesNew(shop, 100)).length, 1000);
});
