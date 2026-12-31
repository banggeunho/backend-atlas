// lab.test.mjs가 컨테이너 안에서 실행하는 작은 프로그램.
import { connect, host, infoOf, openBridge, outcome, product, report, sleep, urlOf, waitUntil } from './client.mjs';
import { createFakeDb } from './fake-db.mjs';
import { evaluate } from './manuscript.mjs';

const modes = {
  async basic() {
    const client = await connect();
    const other = await connect({ url: urlOf(2) });
    await client.set('product:42', '10000');
    const failed = await outcome(client.incr('none').then(() => client.hGet('product:42', 'price')));
    const { maxmemory_human: limit } = await infoOf(client, 'memory');
    return { product, value: await client.get('product:42'), other: await other.get('product:42'), failed, limit };
  },
  // 응답만 버린 명령은 서버에 남고, 명령을 버린 것은 남지 않는다.
  async bridge() {
    const [bridge, watch] = [await openBridge(), await connect()];
    const client = await connect({ url: bridge.url });
    const send = async (key, held) => {
      bridge[held] = true;
      const sent = outcome(client.incr(key));
      await sleep(200);
      bridge.cut();
      bridge[held] = false;
      return { ...await sent, left: await watch.get(key) };
    };
    const reply = await send('reply', 'holdReplies');
    await waitUntil(() => client.isReady, '다시 붙음');
    const request = await send('request', 'holdRequests');
    bridge.refuse();
    await waitUntil(() => client.lastError?.code === 'ECONNREFUSED', '거절');
    await bridge.accept();
    return { reply, request, again: await client.ping() };
  },
  async host() {
    const client = await connect();
    await client.set('kept', '1');
    await host('pause');
    const waiting = client.get('kept');
    const paused = await Promise.race([waiting.then(() => '답함'), sleep(300, '답 없음')]);
    await host('resume');
    const resumed = await waiting;
    await host('kill');
    await waitUntil(() => !client.isReady, '끊김');
    await host('start');
    await waitUntil(() => client.isReady, '다시 붙음');
    return { paused, resumed, afterKill: await client.get('kept'), unknown: (await outcome(host('explode'))).message };
  },
  async db() {
    const db = createFakeDb({ 42: { price: 10000 } });
    const hold = db.holdNext('afterRead');
    const old = db.find(42);
    await hold.reached;
    await db.save(42, { price: 12000 });
    hold.release();
    return { old: await old, now: await db.find(42), none: await db.find(1), reads: db.reads, writes: db.writes };
  },
  async snippet() {
    const { twice } = await evaluate('const twice = async (n) => n * by;', { by: 2 }, ['twice']);
    return { four: await twice(2) };
  },
  async broken() { throw new Error('일부러 낸 오류'); },
  async slow() { await sleep(60_000); },
};
report(await modes[process.argv[2]]());
process.exit(0);
