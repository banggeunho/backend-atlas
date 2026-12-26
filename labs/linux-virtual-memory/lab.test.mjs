import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { kibOf, since } from './memory.mjs';

test('kB 값을 읽고, 없는 이름은 거절한다', () => {
  assert.equal(kibOf('Rss:    2048 kB\nPss: 1 kB\n', 'Rss'), 2048);
  assert.throws(() => kibOf('Rss: 1 kB\n', 'Pss'), /Pss/);
});

test('시작할 때와의 차이를 낸다', () => {
  const start = { address: 100.4, resident: 10, minor: 5, major: 1 };
  assert.deepEqual(since(start, { address: 356.4, resident: 138.2, minor: 9, major: 3 }), { address: 256, resident: 128, minor: 4, major: 2 });
});

test('주소는 잡을 때, 실제 메모리는 쓸 때 늘어난다', () => {
  const output = execFileSync(process.execPath, ['--expose-gc', 'touch.mjs'], { encoding: 'utf8', timeout: 30000 });
  const rows = Object.fromEntries(output.trim().split('\n').slice(1).map((line) => {
    const [name, ...cells] = line.split('\t');
    return [name, cells.map((c) => Number.parseInt(c.replace(',', ''), 10))];
  }));
  const near = (value, expected) => assert.ok(Math.abs(value - expected) <= 12, `${value}이 ${expected} 근처가 아님`);
  near(rows['256MiB 잡음'][0], 256);
  near(rows['256MiB 잡음'][1], 0);
  near(rows['모두 읽음'][1], 0);
  near(rows['절반에 씀'][1], 128);
  near(rows['나머지에 씀'][1], 256);
  near(rows['놓아줌'][1], 0);
  assert.ok(rows['모두 읽음'][2] >= 65_535);
  assert.ok(rows['한 번 더 씀'][2] < 1000);
});
