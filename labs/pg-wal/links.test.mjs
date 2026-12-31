// 8장의 끝에서 인용한 값이 9장과 같은지 본다. 8장이 먼저 공개되므로 9장 쪽에 둔다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (name) => JSON.parse(readFileSync(new URL(`../../content/postgresql/${name}.json`, import.meta.url), 'utf8'));

test('8장이 인용한 WAL의 크기는 9장의 값과 같다', () => {
  const ending = JSON.stringify(read('08-large-values').sections.at(-1));
  const facts = Object.fromEntries(read('09-wal').situation.facts.map(({ label, value }) => [label, value]));
  assert.ok(ending.includes(facts['고친 행의 크기']), facts['고친 행의 크기']);
  assert.ok(ending.includes(`**${facts['남은 WAL'].split(',')[0]}**`), facts['남은 WAL']);
});
