// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 순서는 응답이 온 차례로 가린다.
import net from 'node:net';
import { connect, infoOf, outcome, product, report, sleep, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const KEYS = 1_000_000;
const CHUNK = 1_000;
const WAITING = 5;
const BUSY_AFTER = 30;

const range = (n) => Array.from({ length: n }, (_, i) => i);

// 응답의 내용은 버리고 첫 바이트가 온 때만 알린다. 100만 개를 메모리에 쌓지 않는다.
const sendRaw = (args) => new Promise((resolve, reject) => {
  const socket = net.connect(6379, 's1');
  const command = `*${args.length}\r\n${args.map((arg) => `$${Buffer.byteLength(arg)}\r\n${arg}\r\n`).join('')}`;
  socket.once('error', reject);
  socket.write(command);
  socket.once('data', (data) => { socket.destroy(); resolve(String(data).slice(0, 8)); });
});

const isBusy = async (probe, after = BUSY_AFTER) => (await Promise.race([probe.ping(), sleep(after, 'busy')])) === 'busy';
const slowNames = async (client) => (await client.sendCommand(['SLOWLOG', 'GET', '-1'])).map(([, , , [name]]) => name);
const callsOf = async (client, name) => {
  const found = (await infoOf(client, 'commandstats'))[`cmdstat_${name}`] ?? 'calls=0,usec=0';
  return Object.fromEntries(found.split(',').map((pair) => pair.split('=')).map(([key, value]) => [key, Number(value)]));
};

const resetRecords = async (client) => {
  await client.sendCommand(['SLOWLOG', 'RESET']);
  await client.sendCommand(['CONFIG', 'RESETSTAT']);
};

// 긴 명령이 실행 중인 것을 확인한 뒤 GET 다섯 개를 다른 연결로 보낸다.
// 입출력 스레드가 여럿이면 응답이 도착한 차례가 실행한 차례와 다를 수 있다. 그래서 보낸 때에
// 서버가 남긴 실행 시간을 더해, 긴 명령이 끝나기 전에 답한 GET을 센다.
const pushBehind = async (args) => {
  const [watch, probe] = [await connect(), await connect()];
  const sessions = await Promise.all(range(WAITING).map(() => connect()));
  await resetRecords(watch);
  const sentAt = performance.now();
  let finished = false;
  const long = sendRaw(args).then((head) => { finished = true; return head; });
  await waitUntil(() => isBusy(probe), '긴 명령이 실행 중');
  const overlapped = !finished;
  const answeredAt = await Promise.all(sessions.map((client, i) => client.get(`session:${i}`).then(() => performance.now() - sentAt)));
  const head = await long;
  const entries = await watch.sendCommand(['SLOWLOG', 'GET', '-1']);
  const ranFor = Number(entries.find(([, , , [name]]) => name === args[0])[2]) / 1000;
  const { calls, usec } = await callsOf(watch, 'get');
  return { overlapped, during: answeredAt.filter((at) => at < ranFor).length, head, slow: await slowNames(watch), getCalls: calls, getUsec: usec };
};

const modes = {
  async load() {
    const client = await connect();
    for (const chunk of range(KEYS / CHUNK)) {
      await client.mSet(range(CHUNK).map((i) => [`product:${chunk * CHUNK + i}`, `{"price":${10_000 + i}}`]));
    }
    await client.mSet(range(WAITING).map((i) => [`session:${i}`, `user${i}`]));
    return { keys: await client.dbSize(), memory: (await infoOf(client, 'memory')).used_memory_human };
  },
  keys: () => pushBehind(['KEYS', 'product:*']),
  script: () => pushBehind(['EVAL', 'local n = 0 for i = 1, 30000000 do n = n + 1 end return n', '0']),
  // 짧은 GET을 많이 묶은 EXEC. 실행이 짧아 바쁜지 보는 기준을 낮춘다.
  async exec(count) {
    const [client, watch, probe] = [await connect(), await connect(), await connect()];
    const sessions = await Promise.all(range(WAITING).map(() => connect()));
    await client.sendCommand(['MULTI']);
    for (const _ of range(Number(count) / CHUNK)) await Promise.all(range(CHUNK).map((i) => client.sendCommand(['GET', `session:${i % WAITING}`])));
    await resetRecords(watch);
    const sentAt = performance.now();
    let finished = false;
    const long = client.sendCommand(['EXEC']).then((replies) => { finished = true; return replies.length; });
    await waitUntil(() => isBusy(probe, 3), 'EXEC가 실행 중');
    const overlapped = !finished;
    const answeredAt = await Promise.all(sessions.map((session, i) => session.get(`session:${i}`).then(() => performance.now() - sentAt)));
    const replies = await long;
    const { calls, usec } = await callsOf(watch, 'exec');
    return { overlapped, replies, during: answeredAt.filter((at) => at < usec / 1000).length, slow: await slowNames(watch), calls, usec };
  },
  // 앞의 스크립트가 막은 사이에 도착한 명령들은 같은 바퀴에서 실행된다. 받은 번호가 실행한 차례다.
  async sameTurn() {
    const [blocker, long, probe] = [await connect(), await connect(), await connect()];
    const early = await Promise.all(range(WAITING).map(() => connect()));
    await probe.del('order');
    const started = performance.now();
    const spin = (loops) => `local n = redis.call('INCR', KEYS[1]) for i = 1, ${loops} do end return n`;
    const blocked = blocker.eval(spin(60_000_000), { keys: ['blocker'] }).then(() => performance.now() - started);
    await waitUntil(() => isBusy(probe), '앞의 스크립트가 실행 중');
    const first = early.map((client) => client.incr('order').then((order) => ({ order, at: performance.now() - started })));
    await sleep(20);
    const last = long.eval(spin(120_000_000), { keys: ['order'] }).then((order) => ({ order, at: performance.now() - started }));
    const [freedAt, answers, { order, at }] = [await blocked, await Promise.all(first), await last];
    // 긴 명령이 실행된 시간의 절반보다 먼저 온 응답을 센다.
    const half = freedAt + (at - freedAt) / 2;
    return { orders: answers.map((answer) => answer.order), last: order, early: answers.filter((answer) => answer.at < half).length };
  },
  async threads(count) {
    const client = await connect();
    await client.configSet('io-threads', count);
    const result = await pushBehind(['KEYS', 'product:*']);
    return { ...result, threads: (await client.configGet('io-threads'))['io-threads'] };
  },
  // SCAN을 되풀이하는 동안 다른 연결의 GET이 언제 끝나는지 본다.
  async scan() {
    const [admin, session, watch] = [await connect(), await connect(), await connect()];
    await resetRecords(watch);
    const seen = new Set();
    const sizes = new Set();
    const answeredAt = [];
    let [cursor, calls] = ['0', 0];
    do {
      const page = admin.scan(cursor, { MATCH: 'product:*', COUNT: CHUNK });
      if (calls < WAITING) session.get(`session:${calls}`).then(() => answeredAt.push(calls));
      const { cursor: next, keys } = await page;
      keys.forEach((key) => seen.add(key));
      sizes.add(keys.length);
      [cursor, calls] = [next, calls + 1];
    } while (cursor !== '0');
    return { calls, answeredAt, found: seen.size, sizes: [Math.min(...sizes), Math.max(...sizes)], slow: await slowNames(watch) };
  },
  async emptyPage() {
    const client = await connect();
    const { cursor, keys } = await client.scan('0', { MATCH: 'cart:*', COUNT: 100 });
    return { finished: cursor === '0', keys };
  },
  async blpop() {
    const [waiting, other] = [await connect(), await connect()];
    const popped = waiting.blPop('jobs', 0);
    await waitUntil(async () => (await infoOf(other, 'clients')).blocked_clients === '1', 'BLPOP이 기다림');
    const answered = await other.get('session:0');
    const still = (await infoOf(other, 'clients')).blocked_clients;
    await other.rPush('jobs', 'a');
    return { answered, still, popped: await popped };
  },
  async onlyOnce() {
    const clients = await Promise.all(range(20).map(() => connect()));
    const answers = await Promise.all(clients.map((client, i) => client.set('coupon:first', `user${i}`, { NX: true })));
    return { ok: answers.filter((answer) => answer === 'OK').length, empty: answers.filter((answer) => answer === null).length };
  },
  // 쓰기가 실행된 뒤 응답을 읽지 않고 연결을 끊는다. 다시 보내면 내가 쓴 값 때문에 빈 응답이 온다.
  async lostReply() {
    const client = await connect();
    await client.del('coupon:first');
    const socket = net.connect(6379, 's1');
    socket.pause();
    socket.write('SET coupon:first user7 NX\r\n');
    await waitUntil(() => client.exists('coupon:first'), '쓰기가 실행됨');
    socket.destroy();
    return { again: await client.set('coupon:first', 'user7', { NX: true }), value: await client.get('coupon:first') };
  },
  // 값을 하나라도 쓴 스크립트는 SCRIPT KILL이 거절된다. 끝날 때까지 기다린다.
  async unkillable() {
    const [script, other] = [await connect(), await connect()];
    await other.configSet('busy-reply-threshold', '100');
    const running = script.eval("redis.call('SET', KEYS[1], 'x') for i = 1, 200000000 do end return 'done'", { keys: ['written'] });
    await waitUntil(async () => (await outcome(other.get('session:0'))).message?.startsWith('BUSY'), 'BUSY로 답함');
    const kill = await outcome(other.sendCommand(['SCRIPT', 'KILL']));
    const result = await running;
    await other.configSet('busy-reply-threshold', '5000');
    return { kill: kill.message, result };
  },
  // 원고의 점검 코드. 만료가 있던 키와 다른 키는 그대로여야 한다.
  async fillTtl() {
    const [client, session] = [await connect(), await connect()];
    await client.expire('product:7', 100);
    await resetRecords(session);
    let done = false;
    const check = openChapter('redis/02-command-loop').evaluate('KEYS 대신 SCAN으로 나누기(node-redis 6)', { client }).then(() => { done = true; });
    const user = await session.get('session:1');
    const during = !done;
    // 상황처럼 점검이 도는 내내 세션을 조회한다.
    let [count, longest] = [0, 0];
    while (!done) {
      const sentAt = performance.now();
      await session.get('session:1');
      [count, longest] = [count + 1, Math.max(longest, performance.now() - sentAt)];
    }
    await check;
    const slow = await slowNames(session);
    const [expires] = (await infoOf(client, 'keyspace')).db0.match(/(?<=expires=)\d+/);
    return { user, during, count, longest, slow, expires: Number(expires), kept: await client.ttl('product:7') <= 100, session: await client.ttl('session:1'), range: await client.ttl('product:8') };
  },
  // 기준을 넘긴 스크립트는 멈추지 않고, 다른 명령에 BUSY로 답한다. 기다리는 시간을 줄이려고 기준을 낮췄다.
  async busy() {
    const [script, other] = [await connect(), await connect()];
    await other.configSet('busy-reply-threshold', '200');
    const running = outcome(script.eval('while true do end'));
    await waitUntil(() => isBusy(other), '스크립트가 실행 중');
    const answer = await outcome(other.get('session:0'));
    await other.sendCommand(['SCRIPT', 'KILL']);
    const killed = await running;
    await other.configSet('busy-reply-threshold', '5000');
    return { answer: answer.message, killed: killed.ok, after: await other.get('session:0') };
  },
  // 진단 순서: 긴 명령을 보낸 연결의 이름과 주소, 메인 스레드의 CPU 시간.
  async trace() {
    const [admin, watch] = [await connect({ name: 'admin-page' }), await connect()];
    const cpu = async () => {
      const info = await infoOf(watch, 'cpu');
      return Number(info.used_cpu_user_main_thread) + Number(info.used_cpu_sys_main_thread);
    };
    const spent = async (work) => { const before = await cpu(); await work(); return (await cpu()) - before; };
    await resetRecords(watch);
    const idle = await spent(() => sleep(300));
    // 초가 바뀌기 직전에 시작해, 기록의 시각이 시작한 초인지 끝난 초인지 가린다.
    await sleep(1_950 - (Date.now() % 1_000));
    const startedAt = Date.now();
    const busy = await spent(() => admin.eval('for i = 1, 60000000 do end'));
    const [entry] = await watch.sendCommand(['SLOWLOG', 'GET', '10']);
    const { usec } = await callsOf(watch, 'eval');
    return { idle, busy, usec, startedAt, entry: entry.map((cell) => (Array.isArray(cell) ? cell : String(cell))) };
  },
  // 짧은 명령만 보낸 정상 상태의 기록.
  async normal() {
    const [client, watch] = [await connect(), await connect()];
    await resetRecords(watch);
    for (const i of range(200)) await client.get(`session:${i % WAITING}`);
    return { slow: await slowNames(watch), get: await callsOf(watch, 'get'), keys: await callsOf(watch, 'keys') };
  },
  // 이미 연결한 계정에서 KEYS를 뺀다. command는 원고의 명령이다.
  async denyKeys(...command) {
    const [root, person] = [await connect(), await connect()];
    const name = command[2];
    const keys = () => outcome(person.sendCommand(['KEYS', 'nothing:*']));
    await root.sendCommand(['ACL', 'SETUSER', name, 'reset', 'on', '>secret', '~*', '+@all']);
    await person.sendCommand(['AUTH', name, 'secret']);
    const before = await keys();
    await resetRecords(root);
    await root.sendCommand(command);
    const denied = await keys();
    const [slow, calls] = [await slowNames(root), await callsOf(root, 'keys')];
    const [scan, get] = [await outcome(person.sendCommand(['SCAN', '0'])), await person.get('session:1')];
    await root.sendCommand(['ACL', 'SETUSER', name, 'reset', 'on', '>secret', '~*', '-keys', '+@all']);
    await person.sendCommand(['AUTH', name, 'secret']);
    const wrongOrder = await keys();
    await root.sendCommand(['ACL', 'DELUSER', name]);
    return { before, denied, slow, usec: calls.usec, scan: scan.ok, get, wrongOrder: wrongOrder.ok };
  },
  async defaults() {
    const client = await connect();
    const names = ['slowlog-log-slower-than', 'slowlog-max-len', 'io-threads', 'hz', 'busy-reply-threshold', 'commandlog-reply-larger-than', 'commandlog-request-larger-than'];
    const values = await Promise.all(names.map(async (name) => [name, (await client.configGet(name))[name]]));
    const cpu = Object.keys(await infoOf(client, 'cpu')).filter((key) => key.includes('main_thread'));
    return { product, ...Object.fromEntries(values), cpu, big: await outcome(client.sendCommand(['COMMANDLOG', 'GET', '-1', 'large-reply'])) };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
