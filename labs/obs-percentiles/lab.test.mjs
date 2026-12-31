// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { average, requests, SCENES, servers } from './latency.mjs';

const book = openChapter('observability/05-percentiles');
const { percentile } = await book.evaluate('줄 세워 p99 찾기', {}, ['percentile']);
const { count, merge } = await book.evaluate('구간마다 세고 더하기', {}, ['count', 'merge']);
const { estimate } = await book.evaluate('구간의 개수에서 p99 어림하기', {}, ['estimate']);

const show = (ms) => Math.round(ms).toLocaleString('en');
const wider = (from, to) => (from >= to ? [] : [Math.round(from), ...wider(from * 1.1, to)]);
const FINE = wider(10, 6000);
const plain = (figure) => figure.rows.map(({ cells }) => cells.map((cell) => cell.text ?? cell));
const figure = (label) => book.chapter.sections.flatMap(({ blocks }) => blocks)
  .map((block) => (block.figure ?? block.card?.figure)?.diagram).find((diagram) => diagram?.label === label);

test('표: 평균은 느린 20건을 숨기고 p99에서 드러난다', () => {
  const times = [...requests({ count: 980, slowShare: 0, seed: 3 }), ...requests({ count: 20, slowShare: 1, seed: 4 })];
  const real = [average(times), ...[0.5, 0.95, 0.99].map((q) => percentile(times, q)), Math.max(...times)];
  assert.deepEqual(plain(figure('980건은 짧고 20건은 3초쯤인 1,000건')).map(([value]) => value), real.map((ms) => `${show(ms)}ms`));
});

test('표: 요청이 적으면 p99가 흔들린다', () => {
  const rows = [100, 1000, 10000].map((size) => {
    const all = Array.from({ length: 100 }, (_, i) => percentile(requests({ count: size, slowShare: 0.005, seed: 1000 + i }), 0.99)).sort((a, b) => a - b);
    const over = all.filter((ms) => ms > 1000).length;
    return [`${show(all[0])}ms`, `${show(all[50])}ms`, over ? `100번 가운데 ${over}번` : '0번'];
  });
  assert.deepEqual(plain(figure('같은 서비스의 p99를 100번 구한 결과')), rows);
});

test('표: p99의 평균은 양쪽으로 틀리고, 더한 개수는 실제에 가깝다', () => {
  const rows = Object.values(SCENES).map((scene) => {
    const each = servers(scene);
    const own = each.map((times) => percentile(times, 0.99));
    const merged = merge(each.map((times) => count(FINE, times)));
    return [`${show(scene[0][0])}건`, `${own.map(show).join(' · ')}ms`, ...[average(own), percentile(each.flat(), 0.99), estimate(FINE, merged, 0.99)].map((ms) => `${show(ms)}ms`)];
  });
  assert.deepEqual(book.experimentRows(0), rows);
});

test('상황의 숫자는 느린 서버가 4,000건을 받은 장면의 것이다', () => {
  const [each, quiet] = Object.values(SCENES).map(servers);
  assert.equal(show(average(each.flat())), '167');
  assert.deepEqual([each, quiet].map(([first]) => first.filter((ms) => ms > 2000).length), [245, 3]);
  assert.match(book.chapter.symptom, /167ms/);
});

test('표: 경계가 성글면 어긋나고, 목표가 경계에 있으면 비율은 정확하다', () => {
  const times = servers(SCENES.busySlow).flat();
  const share = (n) => `${((n / times.length) * 100).toFixed(2)}%`;
  const row = (bounds) => {
    const counts = count(bounds, times);
    const at = bounds.indexOf(300);
    const over = at < 0 ? '모름' : share(counts.slice(at + 1).reduce((a, b) => a + b, 0));
    return [`${show(estimate(bounds, counts, 0.95))}ms`, `${show(estimate(bounds, counts, 0.99))}ms`, over];
  };
  assert.equal(FINE.length, 68);
  assert.deepEqual(book.experimentRows(1).map(([, ...rest]) => rest), [
    [`${show(percentile(times, 0.95))}ms`, `${show(percentile(times, 0.99))}ms`, share(times.filter((ms) => ms > 300).length)],
    ...[[100, 1000, 5000], [100, 300, 1000, 3000, 5000], [50, 100, 200, 300, 500, 1000, 2000, 3000, 5000], FINE].map(row)]);
});

test('가장 큰 경계를 넘으면 그 경계까지만 알고, 요청이 없으면 값도 없다', () => {
  assert.equal(estimate([100, 5000], count([100, 5000], [9000, 9000]), 0.99), 5000);
  assert.equal(estimate([100], [0, 0], 0.99), null);
  assert.deepEqual([1, 10, 50].map((n) => `${((1 - 0.99 ** n) * 100).toFixed(1)}%`), plain(figure('한 화면이 기다리는 요청의 수와 느린 화면의 비율')).map(([value]) => value));
});
