import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answer, cellsOf, experiment, question, text } from './chapter.mjs';
import { averageInBucket, averageScan, binarySearchSteps, bucketsOf, looksInOrder, movedKeys, serversFor, treeLevels } from './path.mjs';

const PRODUCTS = [58, 12, 31, 63, 25, 44];
const NOW = 100_000;
const LATER = 10_000_000;
const KB = 1_000;
const GB = 1_000_000_000;
const PER_PAGE = 300;
const says = (phrase) => assert.ok(text.includes(phrase), `원고에 없음: ${phrase}`);

test('상품 여섯 개: 배열에서는 여섯 번째, 묶음에서는 두 번째에 44를 찾는다', () => {
  const buckets = bucketsOf(PRODUCTS, 4);
  assert.deepEqual(buckets, [[12, 44], [25], [58], [31, 63]]);
  const written = cellsOf('상품 여섯 개는 어느 자리에 들어갈까?').map(([, held]) => held.split(', ').map(Number));
  assert.deepEqual(written, buckets);
  says('58, 12, 31, 63, 25, 44번');
  assert.equal(looksInOrder(PRODUCTS, 44), 6);
  assert.equal(looksInOrder(buckets[44 % 4], 44), 2);
});

test('번호 30~60의 상품은 네 묶음 가운데 셋에 흩어져 있다', () => {
  const inRange = PRODUCTS.filter((id) => id >= 30 && id <= 60);
  assert.deepEqual(inRange.toSorted((a, b) => a - b), [31, 44, 58]);
  assert.equal(new Set(inRange.map((id) => id % 4)).size, 3);
});

test('배열 훑기는 100배가 되고, 묶음에서 보는 수는 2를 넘지 않는다', () => {
  assert.equal(Math.round(averageScan(NOW)), 50_001);
  assert.equal(Math.round(averageScan(LATER)), 5_000_001);
  for (const n of [NOW, LATER]) assert.ok(averageInBucket(n, n / 2) < 2);
  assert.deepEqual(experiment['배열을 훑는 비교'], ['5만 번', '500만 번']);
  assert.deepEqual(experiment['해시 테이블의 비교'], ['평균 2번 이하', '평균 2번 이하']);
});

test('인덱스는 300개씩이면 세 페이지 그대로, 200개씩이면 세 페이지에서 네 페이지가 된다', () => {
  const pages = (perPage) => [NOW, LATER].map((n) => treeLevels(n, perPage));
  assert.deepEqual(pages(PER_PAGE), [3, 3]);
  assert.deepEqual(experiment['인덱스 페이지'], pages(PER_PAGE).map((n) => `${n}개`));
  assert.ok(question.includes(`키가 ${PER_PAGE}개씩`));
  assert.equal(answer, '3페이지 그대로다');
  assert.deepEqual([2, 3, 4].map((levels) => PER_PAGE ** levels), [90_000, 27_000_000, 8_100_000_000]);
  says('두 페이지면 9만 개, 세 페이지면 2,700만 개, 네 페이지면 81억 개');
  assert.deepEqual(pages(200), [3, 4]);
  assert.equal(200 ** 3, 8_000_000);
  says('200개씩만 들어가면 세 페이지로 800만 개까지');
});

test('한 페이지에 100개 넘게 담으면 100배에 많아야 한 페이지가 는다', () => {
  for (let perPage = 100; perPage <= 500; perPage += 1) {
    const added = treeLevels(LATER, perPage) - treeLevels(NOW, perPage);
    assert.ok(added === 0 || added === 1, `${perPage}개: ${added}`);
  }
});

test('정렬된 배열의 이진 탐색은 많아야 17번과 24번이다', () => {
  const steps = [NOW, LATER].map(binarySearchSteps);
  assert.deepEqual(steps, [17, 24]);
  assert.deepEqual(experiment['정렬된 배열의 이진 탐색'], steps.map((n) => `${n}번까지`));
});

test('상품 하나가 1KB면 100MB에서 10GB가 되고 4GB 서버는 1대에서 3대가 된다', () => {
  assert.equal(NOW * KB, GB / 10);
  assert.equal(LATER * KB, 10 * GB);
  assert.deepEqual([NOW, LATER].map((n) => serversFor(n * KB, 4 * GB)), [1, 3]);
  assert.deepEqual(experiment['담는 데이터'], ['100MB', '10GB']);
  assert.deepEqual(experiment['캐시 서버'], ['1대 이상', '3대 이상']);
});

test('3대에서 4대로 늘리면 해시값 12개 가운데 9개의 서버가 바뀐다', () => {
  const hashes = Array.from({ length: 12 }, (_, i) => i);
  assert.deepEqual(movedKeys(hashes, 3, 4), [3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const written = cellsOf('서버를 세 대에서 네 대로 늘리면 키는 어디로 갈까?');
  const stay = (hash) => (hash % 3 === hash % 4 ? ', 그대로' : '');
  assert.deepEqual(written, hashes.slice(0, 6).map((h) => [`해시값 ${h}`, `${h % 3}번`, `${h % 4}번${stay(h)}`]));
  const many = Array.from({ length: 1_200 }, (_, i) => i);
  assert.equal(movedKeys(many, 3, 4).length / many.length, 0.75);
});

test('번호 1,000만 개를 8바이트씩 기억하면 80MB다', () => {
  assert.equal(LATER * 8, 80 * KB * KB);
  assert.equal(cellsOf('방문자 1,000만 명을 세는 데 얼마나 기억해야 할까?')[0][1], '80MB 넘게');
});
