// 멈춘 캐시 서버와 꺼진 캐시 서버에 명령을 보내고, 저마다 언제 어떻게 끝나는지 본다.
import { connect, createClient, host, openBridge, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/12-cache-outage');
const LIMIT = 100;
const { within } = await book.evaluate('기다림만 끊기', {}, ['within']);
const rejections = [];
process.on('unhandledRejection', (error) => rejections.push(error.message));

const plain = (client) => ({ client, get: (key) => client.get(key) });
const slowToQuit = { socketTimeout: 1000, reconnectStrategy: () => 200 };
const CLIENTS = {
  basic: async () => plain(await connect()),
  noQueue: async () => plain(await connect({ disableOfflineQueue: true })),
  inFlight: async () => plain(await connect({ commandOptions: { timeout: LIMIT, rejectInFlight: true } })),
  race: async () => { const client = await connect(); return { client, get: (key) => within(LIMIT, client.get(key)) }; },
  socket: async () => plain(await connect({ socket: slowToQuit })),
};
const openAll = async () => Object.fromEntries(await Promise.all(Object.entries(CLIENTS).map(async ([name, open]) => [name, await open()])));

// 끝난 때를 어림으로만 적는다. 정확한 시간은 이 컴퓨터의 값이다.
const watch = (promise) => {
  const [startedAt, seen] = [Date.now(), { state: 'waiting' }];
  seen.done = outcome(promise).then((result) => { Object.assign(seen, { state: result.ok ? 'ok' : 'failed', name: result.name, message: result.message, value: result.value, ms: Date.now() - startedAt }); });
  return seen;
};
const plainOf = ({ state, name, message, value, ms }) => ({ state, name, message, value, ms });
const mapOf = (object, change) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value)]));

const SCENES = {
  // 9초 동안 멈췄다가 다시 움직인다. 그다음 명령이 제 응답을 받는지도 본다.
  async paused() {
    const direct = await connect();
    await direct.mSet({ first: 'one', second: 'two' });
    const all = await openAll();
    await host('pause');
    const seen = mapOf(all, ({ get }) => watch(get('first')));
    await sleep(9000);
    const during = mapOf(seen, plainOf);
    await host('resume');
    await Promise.all(Object.values(seen).map(({ done }) => done));
    await waitUntil(() => Object.values(all).every(({ client }) => client.isReady), '다시 붙음');
    const next = {};
    for (const [name, { get }] of Object.entries(all)) next[name] = await get('second');
    return { during, after: mapOf(seen, plainOf), next, rejections };
  },

  async off() {
    const all = await openAll();
    await host('kill');
    await waitUntil(() => Object.values(all).every(({ client }) => !client.isReady), '끊김을 알아챔');
    const seen = mapOf(all, ({ get }) => watch(get('first')));
    await sleep(8000);
    const during = mapOf(seen, plainOf);
    await host('start');
    return { during, rejections };
  },

  // 멈춘 동안에도 다른 명령을 계속 보낸다. 소켓은 조용할 틈이 없다.
  async busySocket() {
    const { client } = await CLIENTS.socket();
    await host('pause');
    const first = watch(client.get('first'));
    for (let i = 0; i < 20; i += 1) { outcome(client.get('other')); await sleep(200); }
    const during = plainOf(first);
    await sleep(1500);
    const quiet = plainOf(first);
    await host('resume');
    return { during, quiet };
  },

  // 정상인 서버에서도 조용하기만 하면 끊는다.
  async quietSocket() {
    const { client } = await CLIENTS.socket();
    await sleep(1500);
    return { error: client.lastError?.constructor.name ?? null };
  },

  // 연결을 끊은 뒤: 보낸 명령, 그 뒤에 부른 명령, 다시 붙은 뒤의 명령
  async socketAfter(kind) {
    const bridge = await openBridge();
    const direct = await connect();
    await direct.set('first', 'one');
    const strategy = kind === 'own' ? { reconnectStrategy: () => 500 } : {};
    const client = await connect({ url: bridge.url, socket: { socketTimeout: 1000, ...strategy } });
    bridge.holdReplies = true;
    const sent = watch(client.get('first'));
    await sent.done;
    bridge.holdReplies = false;
    const unsent = watch(client.get('first'));
    await unsent.done;
    return { sent: plainOf(sent), unsent: plainOf(unsent), next: await outcome(client.get('first')), rejections };
  },

  // 제한 시간이 지난 뒤 응답 대신 실패가 온다.
  async lateFailure() {
    const bridge = await openBridge();
    const client = await connect({ url: bridge.url });
    bridge.holdReplies = true;
    const raced = await outcome(within(LIMIT, client.get('first')));
    const raw = client.get('first');
    let late = null;
    raw.catch((error) => { late = error.constructor.name; });
    // 명령이 나간 뒤에 끊는다. 나가지 않은 명령은 다시 붙은 뒤에 보내진다.
    await sleep(100);
    bridge.holdReplies = false;
    bridge.cut();
    await waitUntil(() => late, '늦은 실패');
    await sleep(100);
    return { raced: raced.message, late, rejections };
  },

  // 캐시가 꺼진 채 앱을 켠다. 이어서 오류를 듣지 않는 클라이언트가 끊김을 만난다.
  async startWhileOff() {
    const bridge = await openBridge();
    const deaf = createClient({ url: bridge.url });
    await deaf.connect();
    const crashed = [];
    process.on('uncaughtException', (error) => crashed.push(error.constructor.name));
    await host('kill');
    const { client: options } = { client: { url: urlOf(), disableOfflineQueue: true } };
    const late = createClient(options);
    late.on('error', () => {});
    const connecting = watch(late.connect());
    const asked = await outcome(late.get('first'));
    await waitUntil(() => crashed.length, '듣는 곳이 없는 오류');
    await sleep(2000);
    const during = connecting.state;
    await host('start');
    await waitUntil(() => late.isReady, '저절로 붙음', 20_000);
    return { during, asked: asked.name, crashed: crashed[0] };
  },
};

const [name, ...args] = process.argv.slice(2);
report(await SCENES[name](...args));
process.exit(0);
