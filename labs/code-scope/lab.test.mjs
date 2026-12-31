// 표를 다시 얻고, 요청 밖에서 부르면 조용히 넘어가지 않는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('code-structure/04-scope');
test('표: 요청 100번에 만든 객체', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 겹친 요청 스무 개', async () => assert.deepEqual(book.experimentRows(1), await T2()));

test('원고의 코드: 요청 밖에서는 이름을 지어내지 않는다', async () => {
  const built = compile(filesOf(book.codeOf('요청의 값만 나르는 서비스')));
  const { Who } = await built.load('who.js');
  const who = new Who();
  assert.throws(() => who.user, /요청 밖/);
  let later;
  who.run('kim', () => { later = new Promise((done) => { setTimeout(() => done(who.user), 5); }); });
  assert.equal(await later, 'kim');
  built.clean();
});
