// 원고의 발행기를 그대로 돌린다. 부모(scenes.mjs)가 정한 자리에서 멈추고, 보낼 행이 없으면 끝난다.
import pg from 'pg';
import { kafkaOf } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { stopAt, tell } from '../kafka-common/worker.mjs';

const { topic, batch = 100, share = 'none', stop, markFirst } = JSON.parse(process.argv[2]);
const chapter = openChapter('kafka/05-outbox-relay');
let stopped = false;
const pause = async (point) => {
  if (point !== stop || stopped) return;
  stopped = true;
  await stopAt(point);
};

const client = new pg.Client();
client.on('error', () => {});
await client.connect();
const kafka = kafkaOf().producer({ kafkaJS: { idempotent: true } });
await kafka.connect();
tell('pid', client.processID);

const isRead = (text) => text.trimStart().startsWith('SELECT id');
const db = {
  query: async (text, values) => {
    if (!isRead(text)) {
      const done = await client.query(text, values);
      if (text.startsWith('UPDATE')) await pause('marked');
      return done;
    }
    const found = await client.query(share === 'skip' ? `${text} FOR UPDATE SKIP LOCKED` : text, values);
    if (markFirst) await client.query('UPDATE outbox SET sent_at = now() WHERE id = ANY($1)', [found.rows.map(({ id }) => id)]);
    if (found.rows.length) await pause('read');
    return found;
  },
};
const producer = { send: async (record) => { await kafka.send({ ...record, topic }); await pause('sent'); } };
const { relayOnce } = await chapter.evaluate('보내고 나서 표시하는 발행기', { db, producer, BATCH: batch }, ['relayOnce']);

const untilEmpty = async (work) => { while (await work()); };
const ways = {
  none: () => untilEmpty(relayOnce),
  skip: () => untilEmpty(async () => {
    await client.query('BEGIN');
    const sent = await relayOnce();
    await client.query('COMMIT');
    return sent;
  }),
  one: async () => {
    let running = true;
    await chapter.evaluate('락을 쥔 발행기만 보내기', { db, relayOnce, isRunning: () => running, sleep: async () => { running = false; } });
  },
};
let failed = false;
await ways[share]().catch((error) => { failed = true; tell('error', error.message); });
await kafka.disconnect();
await client.end().catch(() => {});
process.exit(failed ? 1 : 0);
