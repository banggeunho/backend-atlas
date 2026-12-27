// 응답을 어느 단계까지 기다렸는지에 따라 무엇이 보이고 무엇을 잃는지 센다.
import { connect, waitFor } from '../pg-common/pg.mjs';
import { caughtUp, docker } from './pair.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const insertOrders = (from, to) => `
  INSERT INTO orders SELECT i, 1, now(), now(), 1, 1000, 'paid', 'NEW-' || i FROM generate_series(${from}, ${to}) AS i`;
const countNew = (db, from) => db.value(`SELECT count(*) FROM orders WHERE id >= ${from}`).then(Number);

export const stopApplying = async ({ r }) => {
  await r.query('SELECT pg_wal_replay_pause()');
  await waitFor(async () => (await r.value('SELECT pg_get_wal_replay_pause_state()')) === 'paused', '적용이 멈춤');
};
export const resume = ({ r }) => r.query('SELECT pg_wal_replay_resume()');

// 세 구간에 밀린 바이트. 본문의 진단 쿼리와 같은 뜻이다.
export const lag = async ({ admin }) => {
  const [row] = await admin.query(`
    SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), sent_lsn), pg_wal_lsn_diff(sent_lsn, flush_lsn), pg_wal_lsn_diff(flush_lsn, replay_lsn)
      FROM pg_stat_replication`);
  const [unsent, unsaved, unapplied] = row.map(Number);
  return { unsent, unsaved, unapplied };
};

export const lateRead = async (pair, from) => {
  await stopApplying(pair);
  await pair.p.query(insertOrders(from, from + 999));
  await waitFor(async () => { const l = await lag(pair); return l.unsent + l.unsaved === 0; }, '레플리카에 저장됨');
  const during = { primary: await countNew(pair.p, from), replica: await countNew(pair.r, from), ...await lag(pair) };
  await resume(pair);
  await caughtUp(pair);
  return { during, after: { primary: await countNew(pair.p, from), replica: await countNew(pair.r, from), ...await lag(pair) } };
};

export const setSynchronous = async (pair, names) => {
  await pair.admin.query(names ? `ALTER SYSTEM SET synchronous_standby_names = '${names}'` : 'ALTER SYSTEM RESET synchronous_standby_names');
  await pair.admin.query('SELECT pg_reload_conf()');
  const want = names ? 'sync' : 'async';
  await waitFor(async () => (await pair.admin.value('SELECT coalesce(min(sync_state), \'\') FROM pg_stat_replication')) === want, want);
};

// SQL 오류는 기다리는 것과 다르므로 실험의 실패로 본다.
const succeeded = ({ code, message }) => {
  if (code !== '00000') throw new Error(`${code} ${message}`);
  return true;
};
const answeredWithin = (running, ms) => Promise.race([running.then(succeeded), pause(ms).then(() => false)]);
const waitEvent = ({ admin, p }) => admin.value(`SELECT coalesce(wait_event, '') FROM pg_stat_activity WHERE pid = ${p.pid}`);

// 레플리카의 적용을 멈춘 채 한 건을 저장한다. 돌아오지 않으면 무엇을 기다리는지 보고, 적용을 켜서 풀어 준다.
export const commitWhilePaused = async (pair, level, id) => {
  await stopApplying(pair);
  await pair.p.query(`SET synchronous_commit = ${level}`);
  const running = pair.p.run(insertOrders(id, id));
  const answered = await answeredWithin(running, 3000);
  const visible = await countNew(pair.r, id);
  const waiting = await waitEvent(pair);
  await resume(pair);
  succeeded(await running);
  await caughtUp(pair);
  await pair.p.query('RESET synchronous_commit');
  return { answered, visible, waiting: answered ? '' : waiting, visibleAfter: await countNew(pair.r, id) };
};

export const readAfterWaiting = async (pair, id) => {
  await stopApplying(pair);
  await pair.p.query(insertOrders(id, id));
  const lsn = await pair.p.value('SELECT pg_current_wal_flush_lsn()');
  const early = await pair.r.value(`WAIT FOR LSN '${lsn}' WITH (TIMEOUT '500ms', NO_THROW)`);
  const seenEarly = await countNew(pair.r, id);
  const other = await connect(pair.replica);
  const waiting = other.value(`WAIT FOR LSN '${lsn}' WITH (TIMEOUT '10s', NO_THROW)`);
  await resume(pair);
  const late = await waiting;
  const seenLate = await countNew(other, id);
  other.close();
  return { early, seenEarly, late, seenLate };
};

// 레플리카가 WAL을 받지 못하게 연결을 끊는다.
const cutStream = async (pair) => {
  await pair.r.query("ALTER SYSTEM SET primary_conninfo = ''");
  await pair.r.query('SELECT pg_reload_conf()');
  await waitFor(async () => (await pair.admin.value('SELECT count(*) FROM pg_stat_replication')) === '0', '연결이 끊김');
};

// 주문을 한 건씩 저장하다가 프라이머리 DB를 강제 종료하고 레플리카를 승격한다.
export const failover = async (pair, { cut, orders = 37, from = 900_000 }) => {
  if (cut) await cutStream(pair);
  let answered = 0;
  let waiting = '';
  while (answered < orders && !waiting) {
    const running = pair.p.run(insertOrders(from + answered, from + answered));
    // 답을 기다리는 채로 강제 종료하면 연결이 끊긴다.
    running.catch(() => {});
    if (await answeredWithin(running, 2000)) answered += 1;
    else waiting = await waitEvent(pair) || '알 수 없음';
  }
  const seenBefore = await countNew(pair.r, from);
  docker('kill', pair.primary.name);
  if (await pair.r.value('SELECT pg_promote(true, 30)') !== 't') throw new Error('승격하지 못함');
  const kept = await countNew(pair.r, from);
  const [[timeline]] = await pair.r.query('SELECT substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8)');
  return { answered, waiting, seenBefore, kept, timeline };
};

// 재고 배치 대신 같은 양의 행을 넣는다. 적용이 멈춘 동안은 배치가 적용보다 빨리 쌓이는 때와 같다.
// 사이에 쉬는 동안에는 적용을 켜서 따라잡게 한다. 끝나고 커밋한 주문 한 건의 앞에 남은 WAL을 돌려준다.
export const walAheadOfOrder = async (pair, { commits, rest, id, rows = 50_000 }) => {
  await pair.p.query('CREATE TABLE IF NOT EXISTS batch (id int, pad text)');
  await caughtUp(pair);
  await stopApplying(pair);
  for (let i = 0; i < commits; i += 1) {
    if (rest && i > 0) {
      await resume(pair);
      await caughtUp(pair);
      await stopApplying(pair);
    }
    await pair.p.query(`INSERT INTO batch SELECT g, repeat('x', 150) FROM generate_series(1, ${rows / commits}) AS g`);
  }
  await pair.p.query(insertOrders(id, id));
  const ahead = Number(await pair.p.value(`SELECT pg_wal_lsn_diff(pg_current_wal_flush_lsn(), '${await pair.r.value('SELECT pg_last_wal_replay_lsn()')}')`));
  await resume(pair);
  await caughtUp(pair);
  return { ahead, visible: await countNew(pair.r, id) };
};

// 배치가 아직 커밋하지 않았어도, 그 앞의 기록만 적용되면 도중에 커밋한 주문은 보인다.
export const orderDuringBatch = async (pair, id) => {
  await pair.p.query('CREATE TABLE IF NOT EXISTS batch (id int, pad text)');
  const batch = await connect(pair.primary);
  await batch.query('BEGIN');
  await batch.query("INSERT INTO batch SELECT g, repeat('x', 150) FROM generate_series(1, 5000) AS g");
  await pair.p.query(insertOrders(id, id));
  await caughtUp(pair);
  const visible = await countNew(pair.r, id);
  await batch.query('ROLLBACK');
  batch.close();
  return visible;
};

const slot = async (admin) => {
  const [[held, wal, status]] = await admin.query(`
    SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn), (SELECT sum(size) FROM pg_ls_waldir()), wal_status FROM pg_replication_slots`);
  return { held: Math.round(Number(held) / 1e6), wal: Math.round(Number(wal) / 1e6), status };
};

// 레플리카를 끈 채 쓰기를 계속한다. 쓴 행은 바로 지우므로 늘어나는 것은 WAL뿐이다.
export const stoppedReplica = async (pair, rounds = 4) => {
  const { admin } = pair;
  docker('stop', '-t', '10', pair.replica.name);
  await waitFor(async () => (await admin.value('SELECT active FROM pg_replication_slots')) === 'f', '슬롯이 멈춤');
  await admin.query('CREATE TABLE IF NOT EXISTS filler (id int, pad text)');
  const seen = [await slot(admin)];
  for (let i = 0; i < rounds; i += 1) {
    await admin.query("INSERT INTO filler SELECT g, repeat(md5(g::text), 30) FROM generate_series(1, 90000) AS g");
    await admin.query('TRUNCATE filler');
    await admin.query('CHECKPOINT');
    seen.push(await slot(admin));
  }
  return seen;
};
