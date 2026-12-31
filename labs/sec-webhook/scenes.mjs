// lab.test.mjs가 컨테이너 안에서 실행하는 장면. SQL은 원고에서 읽는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('security/14-webhook');
const [a, b] = [await session('a'), await session('b')];
await a.rows(`
  DROP TABLE IF EXISTS webhook_inbox, orders;
  CREATE TABLE webhook_inbox (id text PRIMARY KEY, body text NOT NULL);
  CREATE TABLE orders (id text PRIMARY KEY, status text NOT NULL, amount int NOT NULL, currency text NOT NULL);
  INSERT INTO orders VALUES ('A-1', 'waiting', 39000, 'KRW'), ('A-2', 'refunded', 39000, 'KRW'), ('A-3', 'waiting', 39000, 'KRW'), ('A-4', 'waiting', 39000, 'KRW');`);

const SCENES = {
  async inbox() {
    const put = book.codeOf('받은 알림을 번호로 한 번만 적기');
    await Promise.all([a.run(put, ['n-1', '{}']), b.run(put, ['n-1', '{}'])]);
    return (await a.rows('SELECT id FROM webhook_inbox')).length;
  },
  async paid() {
    const pay = book.codeOf('우리가 아는 금액일 때만 결제됨으로');
    for (const values of [['A-1', 39000, 'KRW'], ['A-2', 39000, 'KRW'], ['A-3', 390, 'KRW'], ['A-4', 39000, 'JPY']]) await a.run(pay, values);
    return (await a.rows('SELECT status FROM orders ORDER BY id')).map((row) => row.status);
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
