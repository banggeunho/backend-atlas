// lab.test.mjs가 컨테이너 안에서 실행하는 장면. SQL은 원고에서 읽는다. 두 나라는 스키마 두 개로 흉내 낸다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('traffic/13-regions');
const [send, receive] = book.codeOf('재고를 빼서 보내고 한 번만 더하기').split('\n\n').map((part) => part.replace(/^--.*\n/, '').replace(/;$/, ''));
const [jp, kr] = [await session('jp'), await session('kr')];
for (const [name, side] of Object.entries({ jp, kr })) {
  await side.rows(`
    DROP SCHEMA IF EXISTS ${name} CASCADE;
    CREATE SCHEMA ${name};
    SET search_path = ${name};
    CREATE TABLE stock (item_id int PRIMARY KEY, left_count int NOT NULL);
    CREATE TABLE sent (move_id text PRIMARY KEY, item_id int NOT NULL REFERENCES stock, amount int NOT NULL, got_at timestamptz);
    CREATE TABLE received (move_id text PRIMARY KEY, item_id int NOT NULL REFERENCES stock, amount int NOT NULL);
    INSERT INTO stock VALUES (1, 1000);`);
}
const left = async (side) => (await side.one('SELECT left_count AS n FROM stock')).n;
const both = async () => [await left(jp), await left(kr)];
const move = ['M7', 500, 1];

const steps = [await both()];
await jp.rows(send, move);
steps.push(await both()); // 뺐지만 아직 보내지 않음
const again = await jp.run(send, move); // 답을 잃어 다시 뺌
await kr.rows(receive, move);
steps.push(await both());
const repeated = await kr.rows(receive, move); // 다시 받음
const short = await jp.rows(send, ['M8', 600, 1]);
steps.push(await both());
// 받는 쪽에 상품 행이 없으면 번호도 남지 않는다
const unknown = await kr.run(receive, ['M9', 10, 2]);
const kept = (await kr.rows('SELECT move_id FROM received')).length;
report({ unknown: unknown.code, kept, steps, again: again.code, repeated: repeated.length, short: short.length, noted: (await jp.rows('SELECT move_id FROM sent')).length });
process.exit(0);
