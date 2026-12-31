// TypeORM이 보낸 SQL을 연결 번호와 함께 적는다. Node.js 컨테이너 안에서 쓴다.
import 'reflect-metadata';
import typeorm from 'typeorm';

export const { DataSource, EntitySchema } = typeorm;
export { typeorm };

const pidOf = (runner) => runner?.databaseConnection?.processID;
const recorder = (sent) => ({
  logQuery: (text, params = [], runner) => sent.push({ pid: pidOf(runner), text, params }),
  logQueryError: (error, text, _, runner) => {
    const line = sent.findLast((s) => s.text === text && s.pid === pidOf(runner));
    if (line) line.failed = error.code ?? error.message;
  },
  logQuerySlow() {}, logSchemaBuild() {}, logMigration() {}, log() {},
});

// sent에는 보낸 순서대로 { pid, text, params }가 쌓이고, 실패하면 failed가 붙는다. 비우려면 sent.length = 0.
export const openDataSource = async (options) => {
  const sent = [];
  const db = new DataSource({
    type: 'postgres', host: process.env.PGHOST, username: process.env.PGUSER, database: process.env.PGDATABASE,
    logging: true, logger: recorder(sent), ...options,
  });
  await db.initialize();
  sent.length = 0;
  return { db, sent, pool: db.driver.master };
};
