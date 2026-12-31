// PostgreSQL 옆의 컨테이너 안에서 원고의 쿼리와 커서로 끝까지 받는다. 시각은 100만분의 1초씩 다르거나 같다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('api-contract/08-pagination');
const sql = book.codeOf('마지막 값의 다음 줄 찾기');
const { page, unpack } = await book.evaluate('커서를 싸고 풀기', { Buffer, Error }, ['page', 'unpack']);
const main = await session('main');
await main.rows('CREATE TABLE orders (id bigint PRIMARY KEY, shop_id int NOT NULL, amount bigint NOT NULL, ordered_at timestamptz NOT NULL)');
await main.rows(`INSERT INTO orders SELECT n, 1 + n % 2, 1000, timestamptz '2026-12-30 00:00Z' + make_interval(secs => (n / 6) * 0.000001) FROM generate_series(1, 400) AS n`);
await main.rows('CREATE INDEX orders_list ON orders (shop_id, ordered_at DESC, id DESC)');

const walk = async (change = (at) => at, shop = 1) => {
  const seen = [];
  for (let cursor = null, turn = 0; turn < 100; turn += 1) {
    const last = cursor && unpack(cursor, 'all');
    const rows = await main.rows(sql, [shop, last && change(last.at), last?.id ?? null, 20]);
    const got = page(rows, 20, 'all');
    seen.push(...got.items.map(({ id }) => id));
    // 앞쪽의 주문 하나를 지워도 뒤에는 닿지 않는다.
    await main.rows('DELETE FROM orders WHERE id = (SELECT max(id) FROM orders WHERE shop_id = 2)');
    cursor = got.next;
    if (!cursor) break;
  }
  return [seen.length, new Set(seen).size];
};
const exact = await walk();
const cut = await walk((at) => new Date(at).toISOString());
// 같은 시각의 번호가 세 자리에서 네 자리로 넘어간다.
await main.rows("INSERT INTO orders SELECT n, 3, 1000, '2026-12-30 00:00Z' FROM generate_series(970, 1029) AS n");
const digits = await walk(undefined, 3);
await main.rows('SET enable_seqscan = off');
const plan = (await main.rows(`EXPLAIN ${sql.replace(/\$2::text IS NULL\s+OR/, 'false OR')}`.replaceAll('$1', '1').replaceAll('$2', "'2026-12-30Z'").replaceAll('$3', "'9'").replaceAll('$4', '20'))).map((row) => row['QUERY PLAN']).join('\n');
report({ exact, cut, digits, plan });
process.exit(0);
