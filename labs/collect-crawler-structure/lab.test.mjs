// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { crawl, revisit } from './site.mjs';

const book = openChapter('data-collection/06-crawler-structure');
const { keyOf } = await book.evaluate('주소를 하나로 맞추기', {}, ['keyOf']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-crawler', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());

const comma = (n) => n.toLocaleString('en');

test('표: 주소를 맞추면 상품 수만큼만 요청하고 끝난다', () => {
  const rows = [(href) => href, (href) => keyOf(href)].map((key) => crawl(key, 600)).map(({ sent, items, left }) => [`${sent}번`, `${items}개`, `${comma(left)}개`]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('표: 간 결과로 간격을 정하면 같은 횟수로 덜 틀린다', async () => {
  const { nextEvery } = await book.evaluate('간 결과로 다음 간격 정하기', {}, ['nextEvery']);
  const slower = (every, changed) => (changed ? Math.max(1, Math.floor(every / 2)) : Math.min(10, every + 2));
  const rows = [() => 5, nextEvery, slower].map((rule) => revisit(rule)).map(({ perDay, wrong }) => [`${perDay}번`, `${wrong}개`]);
  assert.deepEqual(rows, book.experimentRows(1).map(([, ...rest]) => rest));
  assert.equal(revisit(nextEvery).longest, 8);
});

test('허락받은 모양의 주소만 하나로 맞춰 넣는다', () => {
  const base = 'https://ra.example/list/cup';
  assert.equal(keyOf('/item/7031?ref=3', base), 'https://ra.example/item/7031');
  assert.equal(keyOf('/item/7031/?color=red&sort=1#top', base), 'https://ra.example/item/7031?color=red');
  assert.equal(keyOf('/item/7031?color=red&sort=2', base), 'https://ra.example/item/7031?color=red');
  assert.equal(keyOf('/item/7031?color=&color=red&color=blue', base), 'https://ra.example/item/7031?color=red&color=blue');
  assert.equal(keyOf('?page=2&view=4', base), 'https://ra.example/list/cup?page=2');
  for (const bad of ['https://other.example/item/1', 'http://10.0.0.5/admin', 'http://ra.example/item/1', '/cart', 'mailto:a@ra.example', 'https://', 'https://ra.example@other.example/item/1']) assert.equal(keyOf(bad, base), null, bad);
});

test('여럿이 넣어도 한 줄이고, 꺼진 워커의 주소는 다시 차례가 된다', async () => {
  assert.deepEqual(await lab.run('collect-crawler-structure/scenes.mjs'), { rows: 20, taken: 20, different: 20, again: true, late: 0, done: 1, twice: 0, days: 3 });
});
