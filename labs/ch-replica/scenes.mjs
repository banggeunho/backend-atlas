// 한 서버에 복제 표 둘을 만들고 둘째가 받아 오는 일을 멈춰, 늦은 복제본에서 무엇이 보이는지 본다.
import { n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/12-replica');
const CREATE = book.codeOf('두 서버가 나눠 갖는 표');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let made = 0;
/** 이름이 다른 두 표가 Keeper의 같은 길을 나눠 갖는다. 운영에서는 서버 둘의 같은 이름이다 */
const pair = async (ch) => {
  made += 1;
  const names = ['one', 'two'].map((replica) => `events_${made}_${replica}`);
  for (const name of names) await ch.run(CREATE.replace('events', name).replace('/clickhouse/tables/events', `/clickhouse/tables/${made}`).replace('{replica}', name));
  const insert = (index, from, settings = {}) => ch.raw(`INSERT INTO ${names[index]} SELECT toDateTime('2026-12-01'), 7, number, 'view', '/a' FROM numbers(${from}, 1000) ORDER BY ALL`, { settings });
  const seen = async () => Promise.all(names.map(async (name) => n((await ch.one(`SELECT count() AS c FROM ${name}`)).c)));
  const sync = () => ch.run(`SYSTEM SYNC REPLICA ${names[1]}`);
  const fetches = (word) => ch.run(`SYSTEM ${word} FETCHES ${names[1]}`);
  return { names, insert, seen, sync, fetches };
};

export const T1 = async (ch) => {
  const { insert, seen, sync, fetches } = await pair(ch);
  await insert(0, 0);
  await sync();
  const rows = [['1,000줄을 넣고 잠시 뒤', ...await seen()]];
  await fetches('STOP');
  await insert(0, 1000);
  await pause(1000);
  rows.push(['둘째가 못 받는 동안 1,000줄 더', ...await seen()]);
  await fetches('START');
  await sync();
  rows.push(['다시 받기 시작한 뒤', ...await seen()]);
  return rows;
};
export const T2 = async (ch) => {
  const { insert, seen, sync, fetches } = await pair(ch);
  await insert(0, 0);
  await sync();
  await fetches('STOP');
  const word = (got) => (got.ok ? '성공' : '알 수 없음 (오류 319)');
  const rows = [];
  rows.push(['두 곳에 있어야 성공', word(await insert(0, 1000, { insert_quorum: 2, insert_quorum_timeout: 2000 })), ...await seen()]);
  rows.push(['같은 묶음을 둘째로 다시', word(await insert(1, 1000)), ...await seen()]);
  await fetches('START');
  await sync();
  rows.push(['둘째가 따라잡은 뒤', '·', ...await seen()]);
  return rows;
};
/** 멈춘 복제본이 원고의 조회에 걸리는지 */
export const lagging = async (ch, sql) => {
  const { names, insert, sync, fetches } = await pair(ch);
  await insert(0, 0);
  await sync();
  await fetches('STOP');
  await insert(0, 1000);
  await pause(1500);
  const rows = await ch.rows(sql);
  await fetches('START');
  await sync();
  return [names, rows, await ch.rows(sql)];
};
/** 조건을 붙여 다시 보내면 둘째가 받을 때까지는 성공이라고 하지 않는다 */
export const sendAgain = async (ch) => {
  const { insert, seen, sync, fetches } = await pair(ch);
  const both = { insert_quorum: 2, insert_quorum_timeout: 2000 };
  await fetches('STOP');
  const stuck = [(await insert(0, 0, both)).ok, (await insert(0, 0, both)).ok];
  await fetches('START');
  await sync();
  return [...stuck, (await insert(0, 0, both)).ok, ...await seen()];
};
/** 둘째가 꺼진 것이 알려지면 쓰기 전에 거절한다 */
export const known = async (ch) => {
  const { names, insert } = await pair(ch);
  await ch.run(`DETACH TABLE ${names[1]} SYNC`);
  const { ok } = await insert(0, 0, { insert_quorum: 2, insert_quorum_timeout: 2000 });
  return [ok, (await ch.one(`SELECT count() AS c FROM ${names[0]}`)).c];
};
