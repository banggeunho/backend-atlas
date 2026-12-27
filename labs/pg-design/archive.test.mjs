// 사용: node --test archive.test.mjs : 보관이 밀린 시간을 보는 SQL과 하루 WAL을 재는 두 방법의 차이를 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { connect, startServer, waitFor } from '../pg-common/pg.mjs';

const { sections } = JSON.parse(readFileSync(new URL('../../content/postgresql/13-design-practice.json', import.meta.url), 'utf8'));
const code = (title) => sections.flatMap((x) => x.blocks).find((x) => x.code?.title === title).code.source;

test('보관이 밀린 시간은 마지막 성공이 방금이어도 드러나고, 밀리지 않으면 0이다', async () => {
  const archiving = await startServer({ name: 'node-pg-design', settings: { archive_mode: 'on' }, lifetime: 90 });
  try {
    const admin = await connect(archiving);
    const command = async (value) => {
      await admin.query(`ALTER SYSTEM SET archive_command = '${value}'`);
      await admin.query('SELECT pg_reload_conf()');
      await waitFor(async () => (await admin.query('SHOW archive_command'))[0]?.[0] === value, '보관 명령');
    };
    const fill = async () => {
      await admin.query("SELECT pg_logical_emit_message(true, 'x', 'y')");
      await admin.query('SELECT pg_switch_wal()');
    };
    const sql = code('보관을 가장 오래 기다린 시간').replace(/;$/, '');
    const look = async () => {
      const [[mode, waiting, oldest]] = await admin.query(`SELECT mode, waiting, extract(epoch FROM oldest) FROM (${sql}) AS x`);
      return { mode, waiting: Number(waiting), oldest: Number(oldest) };
    };
    await command('true');
    await fill();
    await waitFor(async () => (await look()).waiting === 0, '보관이 끝남');
    assert.deepEqual(await look(), { mode: 'on', waiting: 0, oldest: 0 });

    await command('sleep 1');
    for (let i = 0; i < 8; i += 1) await fill();
    await admin.query('SELECT pg_sleep(5)');
    const late = await look();
    assert.ok(late.waiting > 0 && late.oldest > 3, JSON.stringify(late));
    assert.ok(Number(await admin.value('SELECT extract(epoch FROM now() - last_archived_time) FROM pg_stat_archiver')) < 2);
    await waitFor(async () => (await look()).waiting === 0, '밀린 보관이 끝남');

    const wal = async () => {
      await admin.query('SELECT pg_stat_force_next_flush()');
      return [Number(await admin.value("SELECT pg_current_wal_insert_lsn() - '0/0'")), Number(await admin.value('SELECT wal_bytes FROM pg_stat_wal'))];
    };
    const first = await wal();
    for (let i = 0; i < 3; i += 1) await fill();
    const second = await wal();
    assert.ok(second[0] - first[0] > 32 * 2 ** 20, 'LSN 차이에는 일찍 넘긴 파일의 빈 곳이 들어 있다');
    assert.ok(second[1] - first[1] < 2 ** 20, 'wal_bytes에는 들어 있지 않다');
    admin.close();
  } finally {
    archiving.stop();
  }
});
