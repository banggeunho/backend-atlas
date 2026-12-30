// 실제로 암호화한 줄의 수와 바이트를 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { direct, layered } from './model.mjs';
import { phases, rotation } from './rows.mjs';
import { toolsFrom } from './tools.mjs';

const book = openChapter('security/03-key-rotation');
const tools = await toolsFrom(book.codeOf('데이터 열쇠를 감싸고 다시 감싸기'));

test('표: 위 열쇠를 바꿀 때 다시 쓴 양', () => {
  assert.deepEqual(book.experimentRows(0), rotation(tools));
  assert.ok([direct(tools), layered(tools, 1), layered(tools, 100)].every((one) => one.ok));
});

test('표: 서버를 차례로 바꾸는 동안 못 읽은 횟수', () => {
  assert.deepEqual(book.experimentRows(1), phases());
});

test('원고의 코드: 이름표로 열쇠를 고르고, 없는 열쇠면 오류를 낸다', async () => {
  const { makeBox } = await book.evaluate('이름표로 열쇠를 골라 읽기', tools, ['makeBox']);
  const [one, two] = [randomBytes(32), randomBytes(32)];
  const before = makeBox({ keys: new Map([[1, one]]), now: 1 });
  const ready = makeBox({ keys: new Map([[1, one], [2, two]]), now: 2 });
  const old = before.write('010-1111-2222', '줄:1');
  assert.equal(ready.read(old, '줄:1'), '010-1111-2222');
  assert.deepEqual([ready.isOld(old), ready.isOld(ready.write('값', '줄:1'))], [true, false]);
  assert.throws(() => before.read(ready.write('값', '줄:1'), '줄:1'), /없는 열쇠/);
});
