// 주문을 받으면서 샤드를 하나씩 넘기고, 손님에게 성공했다고 답한 저장이 모두 남았는지 센다. 컨테이너 안에서 돌린다.
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, sleep } from '../tx-common/session.mjs';
import { makeCluster, shardOf, SHARDS, slotOf } from './cluster.mjs';

const book = openChapter('data-split/13-design-practice');
const saveSql = book.codeOf('맡은 칸일 때만 저장하기');
const { move } = await book.evaluate('샤드 하나를 넘기는 순서', {}, ['move']);
const cluster = await makeCluster({ closeSql: book.codeOf('칸을 닫기'), openSql: book.codeOf('칸을 닫기').replace('open = false', 'open = true') });
const { dbs, act, goBack, giveUp, same } = cluster;
const [MEMBERS, EACH_SERVER] = [5000, 1500];
const random = seeded(9);
const home = new Map(Array.from({ length: SHARDS }, (_, i) => [i + 1, 0]));

const seedOrders = async () => {
  const rows = Array.from({ length: 40_000 }, () => ({ slot: slotOf(1 + Math.floor(random() * MEMBERS)), amount: 100 }));
  await dbs[0].rows(`INSERT INTO orders SELECT slot, nextval('order_no'), amount FROM jsonb_to_recordset($1::jsonb) AS r(slot int, amount int)`, [JSON.stringify(rows)]);
};

// 서버마다 표를 따로 들고 있고, 거절당했을 때만 새로 읽는다.
const makeServer = async (name) => {
  const links = await Promise.all(dbs.map((_, i) => session(name, { database: i === 0 ? 'old_db' : `shard_${i}` })));
  const table = new Map(home);
  const seen = { saved: [], refused: 0, longest: 0 };
  const save = async (member) => {
    const [slot, started] = [slotOf(member), Date.now()];
    for (;;) {
      const where = table.get(shardOf(slot));
      const row = await links[where].one(saveSql, [slot, 700]);
      if (row) {
        seen.saved.push({ slot, id: row.id });
        seen.longest = Math.max(seen.longest, Date.now() - started);
        return;
      }
      seen.refused += 1;
      await sleep(5);
      table.set(shardOf(slot), home.get(shardOf(slot)));
    }
  };
  return { save, seen, links, table };
};
const keepSaving = async (server) => {
  for (let i = 0; i < EACH_SERVER; i += 1) {
    await server.save(1 + Math.floor(random() * MEMBERS));
    await sleep(2);
  }
};

const stay = async () => true;
const moveOne = (shard, isFine = stay) => move(shard, {
  ...act,
  open: async (one) => { await act.open(one); home.set(one, one); },
  back: async (one, step) => { await (['open', 'watch'].includes(step) ? goBack : giveUp)(one); home.set(one, 0); },
}, isFine);

const tally = async (servers) => {
  const kept = new Map();
  for (const [shard, where] of home) {
    const [low, high] = cluster.span(shard);
    (await dbs[where].rows('SELECT slot, id FROM orders WHERE amount = 700 AND slot BETWEEN $1 AND $2', [low, high]))
      .forEach(({ slot, id }) => kept.set(`${slot}/${id}`, true));
  }
  const saved = servers.flatMap(({ seen }) => seen.saved);
  const answered = new Set(saved.map(({ slot, id }) => `${slot}/${id}`));
  return {
    saved: saved.length, lost: saved.filter(({ slot, id }) => !kept.has(`${slot}/${id}`)).length, extra: [...kept.keys()].filter((key) => !answered.has(key)).length,
    refused: servers.reduce((sum, { seen }) => sum + seen.refused, 0), longest: Math.max(...servers.map(({ seen }) => seen.longest)),
  };
};
// 넘어간 샤드마다 옛 DB에 거꾸로 흘러간 것까지 같은지 본다.
const differing = async () => {
  await sleep(500);
  const answers = [];
  for (const [shard, where] of home) if (where) answers.push(await same(shard));
  return answers.filter((one) => !one).length;
};

const run = async (work) => {
  await seedOrders();
  const servers = [await makeServer('server-1'), await makeServer('server-2')];
  const loops = Promise.all(servers.map(keepSaving));
  const ends = await work(servers);
  const covered = servers.every(({ seen }) => seen.saved.length < EACH_SERVER);
  await loops;
  return { ends, covered, ...(await tally(servers)), differ: await differing() };
};
const all = Array.from({ length: SHARDS }, (_, i) => i + 1);
const inTurn = async (shards, isFine) => {
  const ends = [];
  for (const shard of shards) {
    ends.push(await moveOne(shard, isFine));
    await sleep(100);
  }
  return ends;
};

const scenes = {
  oneByOne: () => run(() => inTurn(all)),
  // 셋째 샤드를 닫고 따라잡다 오류가 나서, 열지 않고 되돌린다.
  giveUp: () => run(async () => [...await inTurn([1, 2, 3], async (step, shard) => {
    if (step === 'drain' && shard === 3) throw new Error('연결이 끊김');
    return true;
  }), ...await inTurn([4])]),
  // 셋째 샤드를 연 뒤 문제가 보여 그 샤드만 되돌린다.
  goBack: () => run(async () => {
    const ends = await inTurn([1, 2, 3], async (step, shard) => {
      if (step === 'watch') await sleep(200);
      return !(step === 'watch' && shard === 3);
    });
    return [...ends, ...await inTurn([4])];
  }),
  // 옛 DB가 칸을 확인하지 않으면, 옛 표를 든 서버의 저장이 옛 DB에 남는다.
  unguarded: () => run(async ([, late]) => {
    const ends = await inTurn([1]);
    const members = Array.from({ length: MEMBERS }, (_, i) => i + 1).filter((member) => shardOf(slotOf(member)) === 1).slice(0, 50);
    for (const member of members) {
      const slot = slotOf(member);
      const { id } = await late.links[0].one(`INSERT INTO orders VALUES ($1, nextval('order_no'), 700) RETURNING id`, [slot]);
      late.seen.saved.push({ slot, id });
    }
    return ends;
  }),
};
report(await scenes[process.argv[2]]());
process.exit(0);
