// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { BATCHED, openPage, USUAL } from './page.mjs';

const book = openChapter('observability/07-reading-traces');
const { pathOf } = await book.evaluate('끝에서 거꾸로 따라가기', {}, ['pathOf']);
const { gapsOf } = await book.evaluate('자식이 덮지 않은 시간 찾기', {}, ['gapsOf']);
const page = await openPage();
const saved = async (change) => page.ms - (await openPage({ ...USUAL, ...change })).ms;
const rowsOf = (label) => book.chapter.sections.flatMap(({ blocks }) => blocks).map(({ figure }) => figure?.diagram)
  .find((diagram) => diagram?.label === label).rows.map(({ label: name, cells }) => [name, ...cells.map((cell) => cell.text ?? cell)]);

test('표: 막대의 길이와 실제로 줄어든 시간은 다르다', async () => {
  const lengthOf = (name) => page.spans.filter((one) => one.name === name).reduce((sum, { start, end }) => sum + end - start, 0);
  const rows = [];
  for (const [key, name] of [['coupon', '쿠폰 조회'], ['prices', '가격 조회'], ['gap'], ['shipping', '배송 조회'], ['orders', '주문 조회'], ['login', '로그인 확인']]) {
    rows.push([name ? `${lengthOf(name)}ms` : '없음', `${await saved({ [key]: 0 })}ms`]);
  }
  rows.push(['', `${await saved({ coupon: 60, ...BATCHED }).then(Math.round)}ms`]);
  assert.deepEqual(book.experimentRows(0).map(([, ...rest]) => rest), rows);
});

test('표: 구간들의 시작과 끝, 고치는 순서마다의 화면', async () => {
  const seen = rowsOf('느린 요청 하나의 구간들').filter(([name]) => !name.includes('24'));
  const names = seen.map(([name]) => name.replace(/^[└　]+ ?/, ''));
  assert.deepEqual(seen.map(([, ...rest]) => rest), names.map((name) => {
    const { start, end } = page.spans.find((one) => one.name === name);
    return [`${start} → ${end}`, `${end - start}ms`];
  }));
  const after = await Promise.all([{}, { coupon: 60 }, { ...BATCHED }, { coupon: 60, ...BATCHED }].map((change) => openPage({ ...USUAL, ...change })));
  assert.deepEqual(rowsOf('쿠폰 조회와 가격 조회를 고친 뒤의 화면').map(([, ms]) => ms), after.map(({ ms }) => `${Math.round(ms)}ms`));
});

test('길 위의 시간을 더하면 전체가 되고, 가려진 조회는 길에 없다', () => {
  const path = pathOf(page.root, page.spans);
  assert.deepEqual(path, [['배송 조회', 90], ['주문 상세 화면', 120], ['쿠폰 조회', 300], ['로그인 확인', 30]].map(([name, ms]) => ({ name, ms })));
  assert.equal(path.reduce((sum, { ms }) => sum + ms, 0), page.ms);
});

test('자식이 바깥보다 늦게 끝나도 길의 합은 전체와 같다', () => {
  const spans = [{ id: 1, parentId: null, name: 'a', start: 0, end: 100 }, { id: 2, parentId: 1, name: 'b', start: 20, end: 130 }, { id: 3, parentId: 2, name: 'c', start: 10, end: 60 }];
  assert.equal(pathOf(spans[0], spans).reduce((sum, { ms }) => sum + ms, 0), 100);
});

test('빈틈은 자식이 덮지 않은 곳이다', () => {
  assert.deepEqual(gapsOf(page.root, page.spans), [{ from: 330, to: 450 }]);
  assert.deepEqual(gapsOf({ id: 1, start: 0, end: 100 }, [{ parentId: 1, start: 120, end: 130 }]), [{ from: 0, to: 100 }]);
  assert.deepEqual(gapsOf({ id: 9, start: 0, end: 50 }, page.spans), [{ from: 0, to: 50 }]);
});
