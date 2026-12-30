// 원고의 코드 둘을 고장 난 서버에 부딪혀 표와 견준다. 로컬 HTTP 서버만 쓴다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { breakEach } from './broken.mjs';

const book = openChapter('reliability/13-postmortem');
const scope = { fetch, AbortSignal };
const claimed = await book.evaluate('고쳤다고 한 코드', scope, ['getReviews']);
const proved = await book.evaluate('고장 내 보고 고친 코드', scope, ['getReviews']);
const before = async (url) => (await fetch(url)).json();
const say = ({ failed, value, seconds }) => {
  const what = failed ? '오류' : value === 'unknown' ? '칸을 비움' : Array.isArray(value) ? '후기' : '오류 글을 후기로 씀';
  return seconds ? `${seconds}초 뒤 ${what}` : what;
};

test('표: 고장마다 돌아온 답', async () => {
  const seen = [];
  for (const getReviews of [before, claimed.getReviews, proved.getReviews]) seen.push(Object.values(await breakEach(getReviews)).map(say));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen);
});

test('원고의 코드: 까닭을 나눠 남기고 1.5초 안에 끝난다', async () => {
  const { error, slow, gone } = await breakEach(proved.getReviews);
  assert.deepEqual([error, slow, gone].map(({ reported }) => reported), ['Error', 'TimeoutError', 'TypeError']);
  assert.ok(slow.took >= 900 && slow.took < 1_500, String(slow.took));
});
