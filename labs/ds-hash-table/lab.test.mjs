import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesOf, capacityFor, maxCapacity, nextCapacity, totalMoves } from './capacity.mjs';
import { compareCount, layout } from './layout.mjs';
import { readFileSync } from 'node:fs';
import { bars, chapter, code, experiment, runCode, states, table, text } from './manuscript.mjs';
import { FULL, SEEDS, countMoves } from './moves.mjs';
import { createPrices } from './prices.mjs';
import { mapFor } from './split.mjs';
import { MIXERS, createHash, createTable } from './table.mjs';

const MIB = 1024 * 1024;
const comma = (n) => n.toLocaleString('en-US');
const mibOf = (keys) => bytesOf(capacityFor(keys)) / MIB;
const show = (mib) => `${Math.round(mib)}MiB`;
const says = (...parts) => parts.forEach((part) => assert.ok(text.includes(part), `원고에 없음: ${part}`));
// run.sh의 출력을 그대로 둔 파일이다. '항목\tMiB' 줄만 읽는다.
const measured = Object.fromEntries(
  readFileSync(new URL('./measured.txt', import.meta.url), 'utf8').split('# tight')[0].split('\n').filter((l) => /\t[\d.]+$/.test(l)).map((l) => l.split('\t')));

test('표 용량과 크기: 가득 찬 뒤 하나를 더 넣으면 두 배', () => {
  assert.deepEqual([4, 5, 8, 9].map(capacityFor), [4, 8, 8, 16]);
  assert.equal(bytesOf(capacityFor(FULL)) / MIB, 112);
  assert.equal(bytesOf(capacityFor(FULL + 1)) / MIB, 224);
});

test('Map 하나의 한도는 16,777,216개, 표는 448MiB', () => {
  assert.equal(maxCapacity(), 16_777_216);
  assert.equal(bytesOf(maxCapacity()) / MIB, 448);
});

test('지운 칸이 절반 이상이면 같은 크기, 아니면 두 배', () => {
  assert.equal(nextCapacity({ live: 3_000_000, deleted: FULL - 3_000_000, capacity: FULL }), FULL * 2);
  assert.equal(nextCapacity({ live: 2_000_000, deleted: FULL - 2_000_000, capacity: FULL }), FULL);
  assert.equal(nextCapacity({ live: FULL / 2, deleted: FULL / 2, capacity: FULL }), FULL);
  assert.equal(nextCapacity({ live: FULL / 2 + 1, deleted: FULL / 2 - 1, capacity: FULL }), FULL * 2);
  assert.equal(nextCapacity({ live: 3, deleted: 0, capacity: 4 }), 4);
});

test('옮기는 방법이 달라도 넣은 키를 모두 찾는다', () => {
  for (const stepwise of [true, false]) {
    const table = createTable({ hash: createHash(7), stepwise });
    for (let key = 1; key <= 5_000; key += 1) {
      table.add(key);
      assert.ok(table.has(1) && table.has(key) && !table.has(key + 1));
    }
    for (let key = 1; key <= 5_000; key += 1) assert.ok(table.has(key));
  }
});

test('옮긴 키의 수: 해시 두 가지와 시드 여덟 개로 센 범위가 원고의 표와 같다', () => {
  const all = countMoves({ keys: FULL, seed: 1, stepwise: false });
  const steps = MIXERS.flatMap((mixer) => SEEDS.map((seed) => countMoves({ keys: FULL, seed, mixer, stepwise: true })));
  const maxes = steps.map((s) => s.max);
  const extras = steps.map((s) => s.extra);
  assert.deepEqual([...new Set(steps.map((s) => s.total))], [all.total]);
  assert.ok(Math.min(...extras) > 2_655_000 && Math.max(...extras) < 2_670_000);
  const mean = extras.reduce((a, b) => a + b) / extras.length;
  assert.deepEqual(experiment('옮기는 방법만'), [
    ['한 번에', `${comma(all.max)}개`, `${comma(all.total)}번`, '그 자리에서'],
    ['조금씩', `${Math.min(...maxes)}~${Math.max(...maxes)}개`, `${comma(all.total)}번`, `약 ${Math.floor(mean / 10_000)}만 번 더 넣은 뒤`],
  ]);
});

test('버킷 수만큼 키를 넣어도 37%쯤은 비고 63%, 265만 개쯤에만 키가 있다', () => {
  for (const mixer of MIXERS) {
    const hash = createHash(3, mixer);
    const used = new Uint8Array(FULL);
    for (let key = 1; key <= FULL; key += 1) used[hash(key) & (FULL - 1)] = 1;
    const filled = used.reduce((a, b) => a + b, 0);
    assert.equal(Math.round((filled / FULL) * 100), 63);
    assert.ok(Math.abs(filled - 2_650_000) < 15_000, `${filled}`);
  }
  says('**37%쯤은 비고**', '63%, 265만 개쯤뿐');
});

test('내용이 같은 객체라도 다른 키다', () => {
  const stock = new Map([[{ shop: 1, id: 7 }, 3]]);
  assert.equal(stock.get({ shop: 1, id: 7 }), undefined);
  const byText = new Map([[`${1}:${7}`, 3]]);
  assert.equal(byText.get('1:7'), 3);
  assert.equal(new Map([[7, 3]]).get('7'), undefined);
});

test('번호로 찾는 가격표: 없는 값과 잘못된 입력을 구분한다', () => {
  const prices = createPrices(10);
  prices.set(3, 0);
  assert.deepEqual([prices.get(3), prices.get(4)], [0, undefined]);
  assert.throws(() => prices.get(10), RangeError);
  assert.throws(() => prices.set(1.5, 100), RangeError);
  assert.throws(() => prices.set(1, 2 ** 31), RangeError);
  assert.throws(() => prices.set(1, -1), RangeError);
  for (const size of [3.5, 0, -1, NaN, Infinity, '10', undefined]) assert.throws(() => createPrices(size), RangeError, `${size}`);
});

test('본문의 작은 예: 다섯 번째 키를 넣으면 버킷 2개, 자리 4개가 4개와 8개로', () => {
  const four = layout([11, 24, 37, 46], capacityFor(4));
  assert.deepEqual(four.buckets, [3, 2]);
  assert.deepEqual(four.entries.map((e) => e.next), [-1, -1, 0, 1]);
  assert.equal(compareCount(four, 11), 2);
  assert.equal(bytesOf(4), 112);
  const five = layout([11, 24, 37, 46, 58], capacityFor(5));
  assert.deepEqual(five.buckets, [1, 2, 4, 0]);
  assert.deepEqual(five.entries.map((e) => e.next), [-1, -1, -1, -1, 3]);
  assert.equal(compareCount(five, 11), 1);
  assert.equal(bytesOf(8), 224);
});

test('본문의 작은 예: 요청한 키가 걸리는 옛 버킷부터 옮긴다', () => {
  const grid = createTable({ hash: (key) => key, stepwise: true });
  const sorted = (keys) => keys.toSorted((a, b) => a - b).join(', ');
  const row = () => { const { main, target } = grid.keys(); return [['옛 표', sorted(main)], ['새 표', sorted(target) || '없음']]; };
  const written = states('조금씩 옮기는 동안');
  [11, 24, 37, 46].forEach((key) => grid.add(key));
  assert.deepEqual(written.s0, row());
  assert.equal(grid.add(58), 0);
  assert.deepEqual(written.s1, row());
  assert.equal(grid.add(63), 1);
  assert.deepEqual(written.s2, row());
  assert.ok(grid.find(37));
  assert.deepEqual(written.s3, row());
  assert.ok(grid.find(24) && grid.find(46));
  assert.equal(grid.moving(), false);
  assert.deepEqual(written.s4, [['옛 표', '버림'], ['새 표', row()[0][1]]]);
});

test('요청한 키의 옛 버킷이 비었으면 앞에서부터 남은 버킷을 옮긴다', () => {
  const grid = createTable({ hash: (key) => key, stepwise: true });
  [8, 1, 5, 2].forEach((key) => grid.add(key)); // 버킷 3은 비어 있다
  grid.add(3);
  assert.equal(grid.add(7), 1);
  assert.deepEqual(grid.keys().main.toSorted(), [1, 2, 5]);
});

test('두 배로 늘리면 키 하나에 두 번꼴, 1,000칸씩 늘리면 2천 번꼴로 옮긴다', () => {
  const keys = FULL + 1;
  assert.equal(totalMoves({ keys, grow: (c) => c * 2 }), 8_388_604);
  assert.equal(Math.round(totalMoves({ keys, grow: (c) => c * 2 }) / keys), 2);
  assert.equal(Math.round(totalMoves({ keys, grow: (c) => c + 1_000 }) / keys), 2_097);
});

test('원고의 그림: 표의 크기', () => {
  const steps = bars('키가 몇 개일 때');
  assert.equal(Object.keys(steps).length, 6);
  for (const [keys, size] of Object.entries(steps)) assert.equal(size, show(mibOf(Number(keys.replace(/[,개]/g, '')))));
  assert.deepEqual(Object.values(bars('1,677만 자리')), [224, 448, 672].map(show));
  const [half, last] = [mibOf(maxCapacity() / 2), mibOf(maxCapacity())];
  assert.deepEqual([half, last, half + last], [224, 448, 672]);
});

test('원고의 그림: 8,388,608개를 넘을 때, 나눈 표는 표마다 든 수로 더한다', () => {
  const full = FULL * 2;
  const splitMib = (keys) => {
    const counts = Array.from({ length: 64 }, (_, i) => Math.floor(keys / 64) + (i < keys % 64 ? 1 : 0));
    assert.equal(counts.reduce((a, b) => a + b), keys);
    return counts.map(mibOf).reduce((a, b) => a + b);
  };
  assert.deepEqual([full, full + 1, full + 63, full + 64].map(splitMib), [224, 227.5, 444.5, 448]);
  assert.deepEqual(bars('옵션이 839만 개'), {
    'Map 하나, 옮기는 동안': `${mibOf(full) + mibOf(full + 1)}MiB`,
    'Map 하나, 옮긴 뒤': `${mibOf(full + 1)}MiB`,
    'Map 64개, 하나 더': `${splitMib(full + 1)}MiB`,
    'Map 64개, 64개 더': `${splitMib(full + 64)}MiB`,
    Int32Array: `${(maxCapacity() * 4) / MIB}MiB`,
  });
  assert.deepEqual([mibOf(full / 64), mibOf(full / 64 + 1)], [3.5, 7]);
  says(`**${comma(full / 64)}개**로 줄고`, '전체가 227.5MiB', '63개만 더 넣어도', '**448MiB**가 됩니다');
});

test('나눈 표를 직접 잰 값: 하나를 더 넣으면 227MiB, 64개를 채우기 전에 힙 한도 460MiB에서 끝난다', () => {
  assert.equal(show(measured['나눈 표, 하나 더']), '227MiB');
  assert.equal(measured['나눈 표, 64개 더'], undefined);
  says('하나를 더 넣은 때는 227MiB였지만, 64개를 더 넣는 도중에');
});

test('배열에서는 맨 뒤의 키까지 네 번, 버킷 두 개에서는 많아야 두 번 비교한다', () => {
  const keys = [11, 24, 37, 46];
  const small = layout(keys, 4);
  assert.equal(keys.indexOf(46) + 1, 4);
  assert.equal(Math.max(...keys.map((key) => compareCount(small, key))), 2);
});

test('원고의 메모리 실험과 잰 값', () => {
  const rows = experiment('번호와 가격을');
  const labels = ['4,194,304개', '하나 더 넣은 직후', 'GC 뒤', '그 하나를 지움', '2097152개까지 지움', '2097151개까지 지움', 'clear'];
  assert.deepEqual(rows.map((row) => row[2]), labels.map((label) => show(measured[label])));
  assert.deepEqual([rows[0], rows[1]].map((row) => row[2]), [mibOf(FULL), mibOf(FULL) + mibOf(FULL + 1)].map(show));
  assert.deepEqual([measured['1194304번 바꿈, 3000000개'], measured['1194305번 바꿈, 3000000개'], measured['13194305번 바꿈, 3000000개']].map(show), [112, 224, 224].map(show));
  assert.equal(13_194_305 - 1_194_305, 12_000_000);
  says('그 뒤로 1,200만 번을 더');
  assert.deepEqual(['Map 하나', 'Map 64개', 'Int32Array'].map((label) => show(measured[label])), ['224MiB', '223MiB', '32MiB']);
  says(`100만 개 넣었더니 ${show(measured['문자열 키 100만 개'])}`);
});

test('확인 문제: 1,677만 자리로 커진 뒤 꼭 4분의 1이 남으면 448MiB 그대로', () => {
  const grown = nextCapacity({ live: FULL * 2, deleted: 0, capacity: FULL * 2 });
  assert.equal(grown / 4, FULL); // 4분의 1보다 적어야 줄어든다
  const answer = chapter.predict.options.find((option) => option.correct);
  assert.equal(answer.text, show(bytesOf(grown) / MIB));
});

test('원고의 연습과 카드에 쓴 계산', () => {
  assert.equal(mibOf(50_000), 1.75);
  assert.equal(mibOf(8_000_000), 224);
  assert.equal(mibOf(7_500_000) * 4, 896);
  says('표는 모두 896MiB', '800만 개면 8,388,608자리, 표만 224MiB', `**${comma(maxCapacity())}개**까지`);
  assert.deepEqual(table('충돌을 예측할 수'), [
    ['고르게 퍼짐', '1.5번', `${comma(10_000 * 1.5)}번`],
    ['한 버킷에 몰림', '5,000.5번', `${comma((10_000 * 10_001) / 2)}번`]]);
  assert.deepEqual(Object.values(bars('표를 늘리는 폭에')), ['2번', '2,097번']);
});

test('원고의 코드: 가격표, 문자열 키 나누기, 객체 키', () => {
  const lab = readFileSync(new URL('./prices.mjs', import.meta.url), 'utf8');
  assert.ok(lab.includes(code('번호를 자리로 쓰는').trim()));
  const { maps, mapFor: written } = runCode(code('문자열 키를 여러'), 'maps, mapFor');
  assert.equal(written('A-1032').get('A-1032'), 19_900);
  assert.equal(maps.reduce((sum, map) => sum + map.size, 0), 1);
  const { stock, keyOf } = runCode(code('객체를 키로'), 'stock, keyOf');
  assert.deepEqual([stock.get({ shop: 1, id: 7 }), stock.get(keyOf(1, 7))], [undefined, 3]);
});

test('문자열 키는 늘 같은 Map으로 가고 네 곳에 고르게 나뉜다', () => {
  const counts = new Map();
  for (let i = 0; i < 100_000; i += 1) counts.set(mapFor(`A-${i}`), (counts.get(mapFor(`A-${i}`)) ?? 0) + 1);
  assert.equal(counts.size, 4);
  for (const count of counts.values()) assert.ok(count > 24_000 && count < 26_000, `${count}`);
});
