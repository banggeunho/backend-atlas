// 본문에 실은 마이그레이션 파일과 다시 실행하는 코드.
export class AddGiftMessage1766900000000 {
  async up(runner) {
    await runner.query(
      "SET LOCAL lock_timeout = '2s'");
    await runner.query(`
      ALTER TABLE orders
        ADD COLUMN gift_message text`);
  }

  async down(runner) {
    await runner.query(
      "SET LOCAL lock_timeout = '2s'");
    await runner.query(`
      ALTER TABLE orders
        DROP COLUMN gift_message`);
  }
}

// 배포 스크립트
export const migrate = async (
  db, sleep, tries = 5,
) => {
  for (let n = 1; n <= tries; n += 1) {
    const ok = await runOnce(db);
    if (ok) return n;
    if (n < tries) await sleep(n * 1e4);
  }
  throw new Error('앞의 트랜잭션을 찾으세요');
};

const runOnce = async (db) => {
  try {
    await db.runMigrations();
    return true;
  } catch (e) {
    if (e.code === '55P03') return false;
    throw e;
  }
};
