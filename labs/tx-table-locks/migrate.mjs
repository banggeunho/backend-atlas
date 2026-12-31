// 본문에 실은 다시 시도하는 코드. client는 연결 하나이고 sleep은 주입받는다.
export const runDdl = async (
  client, ddl, sleep, tries = 5,
) => {
  for (let n = 1; n <= tries; n += 1) {
    const ok = await tryOnce(client, ddl);
    if (ok) return n;
    if (n < tries) await sleep(n * 1e4);
  }
  throw new Error('앞의 트랜잭션을 찾으세요');
};

const tryOnce = async (client, ddl) => {
  try {
    await client.query('BEGIN');
    await client.query(
      "SET LOCAL lock_timeout = '2s'");
    await client.query(ddl);
    await client.query('COMMIT');
    return true;
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '55P03') return false;
    throw e;
  }
};
