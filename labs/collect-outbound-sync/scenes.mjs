// 있어야 할 값의 SQL을 돌리고, 늦게 도착하는 요청을 가짜 채널에 보낸다.
import { named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/13-outbound-sync').codeOf('있어야 할 값을 적고 하나씩 보내기'));
const db = await session('admin');
await db.rows(`DROP TABLE IF EXISTS outbound; CREATE TABLE outbound (item_key text PRIMARY KEY, want jsonb NOT NULL, want_no bigint NOT NULL DEFAULT 1, sent_no bigint NOT NULL DEFAULT 1, try_no bigint NOT NULL DEFAULT 0,
  done_no bigint NOT NULL DEFAULT 1, rank int NOT NULL DEFAULT 4, busy_until timestamptz NOT NULL DEFAULT '-infinity', refresh_at timestamptz NOT NULL DEFAULT now() + interval '25 days')`);
const reset = () => db.rows(`TRUNCATE outbound; INSERT INTO outbound (item_key, want) VALUES ('flask', '{"price": 21000}')`);
const want = (price, rank = 2, key = 'flask') => db.run(sql.want, [key, { price }, rank]);
const done = async (job) => (await db.run(sql.done, [job.item_key, job.try_no])).count;
const take = () => db.one(sql.take);
const timeUp = () => db.rows('UPDATE outbound SET busy_until = clock_timestamp()');
// 채널은 도착한 순서대로 받는다. versions면 저장한 것보다 작은 번호를 거절한다.
const makeChannel = ({ versions = false } = {}) => {
  let kept = { price: 21000, no: 0 };
  return { price: () => kept.price, arrive: ({ want: { price }, sent_no }) => { const no = Number(sent_no); if (!versions || no >= kept.no) kept = { price, no }; } };
};

const eachChange = async () => {
  const channel = makeChannel();
  const [a, b] = [{ want: { price: 18000 }, sent_no: 2 }, { want: { price: 19000 }, sent_no: 3 }];
  channel.arrive(b);
  channel.arrive(a);
  return channel.price();
};
const oneByOne = async () => {
  await reset();
  const channel = makeChannel();
  await want(18000);
  const first = await take();
  await want(19000);
  const other = await take();
  channel.arrive(first);
  await done(first);
  const second = await take();
  channel.arrive(second);
  await done(second);
  return { price: channel.price(), other: other ?? null, rest: (await take()) ?? null };
};
const timedOut = async (versions) => {
  await reset();
  const channel = makeChannel({ versions });
  await want(18000);
  const first = await take();
  await timeUp();
  await want(19000);
  const second = await take();
  channel.arrive(second);
  await done(second);
  channel.arrive(first);
  return { price: channel.price(), lateDone: await done(first) };
};
// 값이 원래대로 돌아와도 결과를 모르는 요청이 남았으면 다시 보낸다.
const backAgain = async () => {
  await reset();
  const same = (await want(21000)).count;
  await want(18000);
  await take();
  await want(21000);
  await timeUp();
  return { same, resend: (await take()).want.price };
};
const ranks = async () => {
  await reset();
  await db.rows(`INSERT INTO outbound (item_key, want) VALUES ('mug', '{"price": 1}'), ('pan', '{"price": 1}')`);
  await want(2, 4, 'mug');
  await want(2, 2, 'pan');
  await want(3, 1, 'mug');
  await want(4, 4, 'mug');
  const order = [(await take()).item_key, (await take()).item_key];
  await db.rows(`UPDATE outbound SET refresh_at = now() WHERE item_key = 'flask'`);
  return [...order, (await take()).item_key];
};
// 기한이 지나 같은 값을 다시 가져갔으면, 옛 워커의 답은 새 워커의 기한을 풀지 못한다.
const sameValue = async () => {
  await reset();
  await want(18000);
  const old = await take();
  await timeUp();
  const now = await take();
  return { no: [old.sent_no, now.sent_no].map(Number), old: await done(old), stolen: (await take()) ?? null, now: await done(now) };
};
// 새 상품은 바로 차례가 되고, 다 보낸 뒤 새로 고칠 때는 급하지 않은 것으로 돌아간다.
const added = async () => {
  await reset();
  await db.rows(`INSERT INTO outbound (item_key, want, done_no, rank) VALUES ('new', '{"price": 1}', 0, 1)`);
  const job = await take();
  await done(job);
  return [job.item_key, (await db.one(`SELECT rank FROM outbound WHERE item_key = 'new'`)).rank];
};
const [ordered, late, versioned] = [await oneByOne(), await timedOut(false), await timedOut(true)];
const result = { prices: [await eachChange(), ordered.price, late.price, versioned.price], other: ordered.other, rest: ordered.rest, lateDone: late.lateDone, back: await backAgain(), ranks: await ranks(), again: await sameValue(), added: await added() };
await db.end();
report(result);
