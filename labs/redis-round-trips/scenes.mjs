// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 시간은 재지 않고 읽은 횟수와 순서로 본다.
import net from 'node:net';
import { createClientPool } from 'redis';
import { connect, createClient, infoOf, openBridge, outcome, report, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { openGate } from './gate.mjs';

const [OLD, NEW] = ['12000', '10000'];
const book = openChapter('redis/03-round-trips');
const [client, watcher] = [await connect(), await connect()];
await client.flushAll();

const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
const keyOf = (id) => `product:${id}`;
const seed = (count) => client.mSet(range(count).map((id) => [keyOf(id), JSON.stringify({ id })]));
const stat = async (name) => Number((await infoOf(watcher, 'stats'))[name]);
// 두 번째 INFO를 읽은 한 번을 뺀다.
const readsOf = async (work) => {
  const before = await stat('total_reads_processed');
  const value = await work();
  return { reads: await stat('total_reads_processed') - before - 1, value };
};
const callsOf = async (command) => Number((await infoOf(watcher, 'commandstats'))[`cmdstat_${command}`]?.match(/calls=(\d+)/)[1] ?? 0);
const run = (title, scope, name) => book.evaluate(title, { client, ids: range(50), ...scope }, [name]).then((made) => made[name]);

const FIFTY = {
  loop: () => run('하나씩 기다리며 읽기', {}, 'products'),
  all: () => run('기다리지 않고 이어 보내기', {}, 'products'),
  mget: () => run('명령 하나로 모아 읽기', {}, 'products'),
  pipeline: () => range(50).reduce((batch, id) => batch.get(keyOf(id)), client.multi()).execAsPipeline(),
};
// 같은 가격을 처음과 끝에 두 번 읽는다. 앞의 절반만 닿은 때에 다른 연결이 가격을 바꾼다.
const TWICE = {
  pipeline: (via) => Promise.all([via.get('price:42'), ...range(20).map((id) => via.get(keyOf(id))), via.get('price:42')]),
  mget: (via) => via.mGet(['price:42', ...range(20).map(keyOf), 'price:42']),
  script: (via) => via.eval(`local first = redis.call('GET', KEYS[1])\n-- ${'x'.repeat(400)}\nreturn { first, redis.call('GET', KEYS[1]) }`, { keys: ['price:42'] }),
};

// 응답을 읽지 않는 연결로 GET을 이어 보내, 서버가 쌓은 응답의 크기를 본다.
const unreadReplies = async (count) => {
  await client.set('row', 'x'.repeat(1_000));
  const socket = net.connect(6379, 's1');
  await new Promise((resolve) => { socket.once('connect', resolve); });
  socket.pause();
  socket.write('*3\r\n$6\r\nCLIENT\r\n$7\r\nSETNAME\r\n$4\r\nlazy\r\n');
  const before = await callsOf('get');
  socket.write('*2\r\n$3\r\nGET\r\n$3\r\nrow\r\n'.repeat(count));
  await waitUntil(async () => await callsOf('get') - before === count, '모두 실행됨');
  const line = (await watcher.sendCommand(['CLIENT', 'LIST'])).split('\n').find((text) => text.includes('name=lazy'));
  socket.destroy();
  return Number(line.match(/omem=(\d+)/)[1]);
};
const settled = (promise) => { const state = { done: false }; promise.then(() => { state.done = true; }, () => { state.done = true; }); return state; };

const modes = {
  async reads(kind) {
    await seed(50);
    const calls = await callsOf(kind === 'mget' ? 'mget' : 'get');
    const { reads, value } = await readsOf(FIFTY[kind]);
    return { reads, calls: await callsOf(kind === 'mget' ? 'mget' : 'get') - calls, count: value.length };
  },
  // 값이 크면 한꺼번에 보내도 서버가 여러 번 나누어 읽는다.
  async bigWrites() {
    const value = 'x'.repeat(100_000);
    return { reads: (await readsOf(() => Promise.all(range(50).map((id) => client.set(`big:${id}`, value))))).reads };
  },
  async interleave(kind) {
    await seed(20);
    await client.set('price:42', OLD);
    const gate = await openGate();
    const via = await connect({ url: gate.url });
    const before = await callsOf('get');
    gate.requests.closeAfter(200);
    const reading = TWICE[kind](via);
    await gate.requests.reached();
    if (kind === 'pipeline') await waitUntil(async () => await callsOf('get') > before, '앞의 명령이 실행됨');
    await client.set('price:42', NEW);
    gate.requests.open();
    const values = await reading;
    return { first: values[0], last: values.at(-1) };
  },
  // 연결 하나를 함께 쓰는 두 요청. 앞의 명령이 기다리면 뒤의 GET도 답을 받지 못한다.
  async blocked() {
    await client.set('session:7', 'user7');
    const shared = await connect();
    const order = [];
    const popping = shared.blPop('queue:mail', 0).then(() => order.push('BLPOP'));
    await waitUntil(async () => (await infoOf(watcher, 'clients')).blocked_clients === '1', '기다리는 연결');
    const behind = shared.get('session:7').then(() => order.push('GET'));
    const state = settled(behind);
    const other = await client.get('session:7');
    const flags = (await watcher.sendCommand(['CLIENT', 'LIST'])).split('\n').find((line) => / flags=\w*b\w* /.test(line));
    const waited = !state.done;
    await client.lPush('queue:mail', 'x');
    await Promise.all([popping, behind]);
    return { other, waited, order, cmd: flags.match(/ cmd=(\S+)/)[1] };
  },
  // 원고의 코드: 기다리는 명령에 연결을 따로 둔다. 끊긴 뒤에도 다음 메일을 받는다.
  async separate() {
    await client.set('session:7', 'user7');
    const sent = [];
    const scope = { client, send: async (mail) => { sent.push(mail); }, sleep: () => new Promise((resolve) => { setTimeout(resolve, 10); }), console: { error: () => {} } };
    await book.evaluate('기다리는 명령에 연결 따로 주기', scope, ['waiting']);
    const blocked = () => waitUntil(async () => (await infoOf(watcher, 'clients')).blocked_clients === '1', '기다리는 연결');
    await blocked();
    const answered = await client.get('session:7');
    await client.lPush('mail', 'a');
    await waitUntil(() => sent.length === 1, '첫 메일');
    await blocked();
    const waitingId = async () => (await watcher.sendCommand(['CLIENT', 'LIST'])).split('\n').find((line) => line.includes('cmd=blpop'))?.match(/^id=(\d+)/)[1];
    const old = await waitingId();
    await watcher.sendCommand(['CLIENT', 'KILL', 'ID', old]);
    await waitUntil(async () => { const now = await waitingId(); return now && now !== old; }, '다시 기다림');
    await client.lPush('mail', 'b');
    await waitUntil(() => sent.length === 2, '끊긴 뒤의 메일');
    return { answered, sent };
  },
  // 모두 실행된 뒤 응답만 오지 않고 끊긴다.
  async lostReplies() {
    const bridge = await openBridge();
    const via = await connect({ url: bridge.url });
    await client.set('coupon:left', '1');
    bridge.holdReplies = true;
    const many = Promise.allSettled(range(50).map(() => via.incr('count')));
    const coupon = outcome(via.eval(book.codeOf('남은 수를 확인하고 줄이기'), { keys: ['coupon:left'] }));
    await waitUntil(async () => await client.get('coupon:left') === '0' && await client.get('count') === '50', '모두 실행됨');
    bridge.holdReplies = false;
    bridge.cut();
    const rejected = (await many).filter(({ status }) => status === 'rejected').length;
    return { rejected, count: await client.get('count'), coupon: (await coupon).ok, again: await via.eval(book.codeOf('남은 수를 확인하고 줄이기'), { keys: ['coupon:left'] }) };
  },
  // 도중에 하나가 실패해도 MULTI와 스크립트의 앞선 쓰기는 남는다.
  async noRollback() {
    await client.set('text', 'x');
    const multi = await outcome(client.multi().set('m:1', '1').incr('text').set('m:2', '1').exec());
    const script = await outcome(client.eval("redis.call('SET', 'l:1', '1') redis.call('INCR', 'text') redis.call('SET', 'l:2', '1')"));
    return { ok: [multi.ok, script.ok], left: await client.mGet(['m:1', 'm:2', 'l:1', 'l:2']) };
  },
  async mgetWrongType() {
    await client.set('product:1', 'x');
    await client.hSet('product:2', { a: '1' });
    return { mget: await client.mGet(['product:1', 'product:2', 'product:3']), get: (await outcome(client.get('product:2'))).ok };
  },
  // 큰 응답이 오는 도중이면, 같은 연결의 작은 응답은 뒤에 선다.
  async bigReply() {
    await client.set('report', 'x'.repeat(5_000_000));
    await client.set('session:7', 'user7');
    const gate = await openGate();
    const shared = await connect({ url: gate.url });
    const order = [];
    gate.replies.closeAfter(100_000);
    const big = shared.get('report').then(() => order.push('report'));
    const small = shared.get('session:7').then(() => order.push('session'));
    const state = settled(small);
    await gate.replies.reached();
    const other = await client.get('session:7');
    const waited = !state.done;
    gate.replies.open();
    await Promise.all([big, small]);
    return { other, waited, order };
  },
  async subscribed(RESP) {
    const via = await connect({ RESP: Number(RESP) });
    await via.subscribe('news', () => {});
    return outcome(via.get('session:7'));
  },
  // 요청 1이 지켜보던 키를 남이 바꿨는데, 같은 연결의 요청 2가 WATCH를 끝내 버린다.
  async sharedWatch() {
    const shared = await connect();
    await client.set('stock:42', '1');
    await shared.watch('stock:42');
    const unrelated = await outcome(shared.multi().set('view:9', '1').exec());
    await client.set('stock:42', '0');
    const first = await outcome(shared.multi().set('stock:42', '9').exec());
    const alone = await connect();
    await alone.watch('stock:42');
    await client.set('stock:42', '0');
    const guarded = await outcome(alone.multi().set('stock:42', '9').exec());
    return { unrelated: unrelated.ok, first: first.ok, guarded: guarded.name };
  },
  // 남이 지켜보던 키가 바뀌면 상관없는 내 쓰기가 취소된다. UNWATCH를 부르면 저장된다.
  async leftoverWatch(clean) {
    const pool = createClientPool({ url: urlOf() }, { minimum: 1, maximum: 1 });
    pool.on('error', () => {});
    await pool.connect();
    await client.set('stock:42', '1');
    await pool.execute(async (one) => { await one.watch('stock:42'); if (clean === 'true') await one.unwatch(); });
    await client.set('stock:42', '0');
    const order = await pool.execute((one) => outcome(one.multi().set('order:9', '1').exec()));
    return { saved: order.ok, name: order.name ?? null };
  },
  async failures() {
    await seed(3);
    await client.lPush('product:2:list', 'x');
    const commands = () => [client.get('product:1'), client.get('product:2:list'), client.incr('count')];
    const all = await outcome(Promise.all(commands()));
    const pipeline = await outcome(client.multi().get('product:1').get('product:2:list').incr('count').execAsPipeline());
    const each = await run('명령마다 성공과 실패 보기', { ids: ['1', '2:list', '3'] }, 'results');
    return { all: all.ok, pipeline: pipeline.ok, each: each.map(({ status }) => status), count: await client.get('count') };
  },
  async batches(count) {
    await client.set('product:1', 'x');
    const { reads, value } = await readsOf(() => run('한 번에 보낼 개수를 정해 나눠 보내기', { ids: range(Number(count)) }, 'products'));
    return { reads, count: value.length, first: value[0] };
  },
  async unread() {
    return { small: await unreadReplies(1_000), large: await unreadReplies(20_000) };
  },
  // 하나 남은 쿠폰에 두 요청이 온다. 읽고 줄이면 둘 다 받고, 스크립트면 하나만 받는다.
  async coupon() {
    const script = book.codeOf('남은 수를 확인하고 줄이기');
    const key = 'coupon:left';
    await client.set(key, '1');
    const seen = [await client.get(key), await watcher.get(key)];
    const apart = [];
    for (const left of seen) if (Number(left) > 0) apart.push(await client.decr(key));
    await client.set(key, '1');
    const { reads, value } = await readsOf(() => Promise.all([client, client].map((via) => via.eval(script, { keys: [key] }))));
    return { apart, together: value, reads, left: await client.get(key), missing: await client.eval(script, { keys: ['coupon:none'] }) };
  },
  // 목록 하나를 스무 번 읽는 동안 늘어난 명령 수와 읽은 횟수
  async ratio(kind) {
    await seed(50);
    const stats = await infoOf(watcher, 'stats');
    for (const _ of range(20)) await FIFTY[kind]();
    const next = await infoOf(watcher, 'stats');
    const grown = (name) => Number(next[name]) - Number(stats[name]) - 1;
    return { commands: grown('total_commands_processed'), reads: grown('total_reads_processed') };
  },
  // 상황의 메인 화면: 목록 여덟 개를 차례로 하나씩 / 함께 MGET으로.
  async mainScreen() {
    await seed(50);
    const lists = range(8);
    const before = await readsOf(async () => { for (const _ of lists) await FIFTY.loop(); });
    const fixed = await readsOf(() => Promise.all(lists.map(() => FIFTY.mget())));
    return { before: before.reads, after: fixed.reads, filled: fixed.value.every((list) => list.length === 50 && list.every(Boolean)) };
  },
  // 풀에서 하나씩 빌려 기다리면, 함께 쓰는 연결은 멈추지 않는다.
  async pool() {
    await client.set('session:7', 'user7');
    const pool = createClientPool({ url: urlOf() }, { minimum: 1, maximum: 2 });
    pool.on('error', () => {});
    await pool.connect();
    const jobs = [pool.blPop('mail', 0), pool.blPop('mail', 0)];
    await waitUntil(async () => (await infoOf(watcher, 'clients')).blocked_clients === '2', '둘 다 기다림');
    const answered = await client.get('session:7');
    await client.lPush('mail', ['a', 'b']);
    const got = (await Promise.all(jobs)).map(({ element }) => element).sort();
    const guarded = await pool.execute(async (one) => {
      await one.watch('stock:42');
      await client.set('stock:42', '0');
      return outcome(one.multi().set('stock:42', '9').exec());
    });
    return { answered, got, guarded: guarded.name };
  },
  async limits() {
    const { maxclients } = await watcher.configGet('maxclients');
    const { connected_clients: connected } = await infoOf(watcher, 'clients');
    const more = await Promise.all(range(3).map(() => connect()));
    const grown = Number((await infoOf(watcher, 'clients')).connected_clients) - Number(connected);
    more.forEach((one) => one.destroy());
    return { maxclients, grown };
  },
  async sameTick() {
    const lazy = createClient({ url: urlOf() });
    await lazy.connect();
    const { reads } = await readsOf(async () => { for (const id of range(3)) await Promise.all([lazy.get(keyOf(id)), lazy.get(keyOf(id + 1))]); });
    return { reads };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
