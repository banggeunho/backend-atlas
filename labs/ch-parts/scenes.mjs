// 넣는 묶음의 크기와 파트의 수, 서버가 모아 주는 삽입의 응답을 본다. 합치기는 멈춰 두고 센다.
import { setTimeout as sleep } from 'node:timers/promises';
import { n } from '../ch-common/events.mjs';

const ROWS = 1_000;
const lineOf = (i) => JSON.stringify({ at: 1_796_100_000 + i, seller_id: i % 100, page: `/products/${i % 500}` });
const make = async (ch, name) => {
  await ch.run(`CREATE TABLE ${name} (at DateTime, seller_id UInt32, page String) ENGINE = MergeTree ORDER BY (seller_id, at)`);
  await ch.run(`SYSTEM STOP MERGES ${name}`);
};
const insert = (ch, name, lines, settings) => ch.raw(`INSERT INTO ${name} FORMAT JSONEachRow`, { body: lines.join('\n'), settings });
const sendAll = async (jobs, width = 20) => {
  const results = [];
  for (let i = 0; i < jobs.length; i += width) results.push(...await Promise.all(jobs.slice(i, i + width).map((job) => job())));
  return results;
};
const stateOf = async (ch, name) => {
  const { parts, files } = await ch.one(`SELECT count() AS parts, sum(files) AS files FROM system.parts WHERE active AND table = '${name}'`);
  return { parts, files, rows: (await ch.one(`SELECT count() AS c FROM ${name}`)).c };
};

export const T1 = async (ch) => {
  const rows = [];
  for (const size of [1, 10, 100, ROWS]) {
    const name = `batch_${size}`;
    await make(ch, name);
    const jobs = Array.from({ length: ROWS / size }, (_, k) => () => insert(ch, name, Array.from({ length: size }, (_x, i) => lineOf(k * size + i)), { async_insert: 0 }));
    const results = await sendAll(jobs);
    if (results.some((one) => !one.ok)) throw new Error('모두 들어가야 함');
    const { parts, rows: stored } = await stateOf(ch, name);
    if (stored !== ROWS) throw new Error('줄 수가 다름');
    rows.push([`${n(size)}줄`, n(jobs.length), n(parts)]);
  }
  return rows;
};

const HOLD = { async_insert: 1, async_insert_use_adaptive_busy_timeout: 0, async_insert_busy_timeout_ms: 1000 };
export const T2 = async (ch) => {
  const ways = [['바로 저장', { async_insert: 0 }], ['모아 저장, 기다림', { ...HOLD, wait_for_async_insert: 1 }], ['모아 저장, 기다리지 않음', { ...HOLD, async_insert_busy_timeout_ms: 20_000, wait_for_async_insert: 0 }]];
  const rows = [];
  for (const [index, [label, settings]] of ways.entries()) {
    const name = `way_${index}`;
    await make(ch, name);
    const results = await sendAll(Array.from({ length: 100 }, (_, i) => () => insert(ch, name, [lineOf(i)], settings)), 25);
    if (results.some((one) => !one.ok)) throw new Error('모두 성공이라고 답해야 함');
    const seen = await stateOf(ch, name);
    await ch.run('SYSTEM FLUSH ASYNC INSERT QUEUE');
    const later = await stateOf(ch, name);
    if (later.rows !== 100) throw new Error(`끝내 100줄이어야 함: ${later.rows}`);
    const broken = await insert(ch, name, ['{"at": "어제", "seller_id": 1}'], settings);
    await sleep(50);
    rows.push([label, later.parts > 10 ? `${later.parts}개` : '10개 이하', `${seen.rows}줄`, broken.ok ? '성공' : '거절']);
  }
  return rows;
};
/** 합치기가 따라가지 못하면 삽입을 거절한다. 상한을 낮춰 본다 */
export const refuse = async (ch) => {
  await make(ch, 'limited');
  await ch.run('ALTER TABLE limited MODIFY SETTING parts_to_delay_insert = 0, parts_to_throw_insert = 20');
  for (let i = 0; i < 40; i += 1) {
    const got = await insert(ch, 'limited', [lineOf(i)], { async_insert: 0 });
    if (!got.ok) return { after: i, code: got.code, text: got.text };
  }
  return null;
};
/** 작은 파트는 모든 열을 파일 하나에 담는다 */
export const smallPart = async (ch) => {
  await make(ch, 'tiny');
  await insert(ch, 'tiny', [lineOf(1)], { async_insert: 0 });
  return (await ch.one("SELECT part_type AS kind FROM system.parts WHERE active AND table = 'tiny'")).kind;
};
