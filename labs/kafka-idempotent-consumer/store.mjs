// 원고의 테이블과 핸들러를 이름(schema)마다 따로 준비한다. 대책 없음과 오프셋 기록은 원고의 핸들러와 견줄 대상이다.
import pg from 'pg';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const chapter = openChapter('kafka/12-idempotent-consumer');
const subtract = (db, { count, productId }) => db.query('UPDATE stock SET count = count - $1 WHERE product_id = $2', [count, productId]);

export const openStore = async (schema) => {
  const connect = async () => {
    const db = new pg.Client({ options: `-c search_path=${schema}` });
    await db.connect();
    return db;
  };
  const main = await connect();
  const transactionOn = (db) => async (work) => {
    await db.query('BEGIN');
    try {
      const done = await work(db);
      await db.query('COMMIT');
      return done;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  };
  const deductOn = async (db, scope = {}, edit = (source) => source) => {
    const source = edit(chapter.codeOf('기록과 차감을 함께 커밋하는 핸들러'));
    const { deduct } = await evaluate(source, { inTransaction: transactionOn(db), ...scope }, ['deduct']);
    return deduct;
  };
  const viewSql = chapter.codeOf('더 새것일 때만 덮어쓰기');
  const orderOf = (message) => JSON.parse(message.value);
  const byOffset = ({ topic, partition, message }) => transactionOn(main)(async (db) => {
    const { rowCount } = await db.query('INSERT INTO processed_offsets VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [topic, partition, message.offset]);
    if (rowCount) await subtract(db, orderOf(message));
  });
  // 배포의 1단계: 기록은 남기지만 거르지 않는다.
  const record = ({ message }) => transactionOn(main)(async (db) => {
    await db.query("INSERT INTO processed_events (task, event_id) VALUES ('inventory-deduct', $1) ON CONFLICT DO NOTHING", [String(message.headers['event-id'])]);
    await subtract(db, orderOf(message));
  });
  return {
    main, connect, deductOn, chapter,
    create: async () => {
      await main.query(`CREATE SCHEMA ${schema}`);
      await main.query(chapter.codeOf('처리 기록을 담는 테이블'));
      await main.query(`CREATE TABLE processed_offsets (topic text, partition int, "offset" bigint, PRIMARY KEY (topic, partition, "offset"));
        CREATE TABLE stock (product_id int PRIMARY KEY, count int NOT NULL);
        INSERT INTO stock SELECT n, 10 FROM generate_series(1, 5) n;
        CREATE TABLE order_views (order_id bigint PRIMARY KEY, status text, version int)`);
    },
    handlers: {
      none: ({ message }) => subtract(main, orderOf(message)),
      offset: byOffset,
      record,
      event: await deductOn(main),
    },
    view: (order) => main.query(viewSql, order),
    usedOf: async (productId) => 10 - (await main.query('SELECT count FROM stock WHERE product_id = $1', [productId])).rows[0].count,
  };
};
