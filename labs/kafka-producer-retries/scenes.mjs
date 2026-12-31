// 응답이나 요청을 한 번 버려 재시도를 일으키고 로그에 남은 것을 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { createTopic, kafkaOf, outcome, readAll, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { openBridge } from '../kafka-common/bridge.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const bridge = await openBridge();
const viaBridge = [bridge.address];
const SHORT = { 'socket.timeout.ms': 1000, 'request.timeout.ms': 1000 };
const makers = {
  confluent: (options, raw) => kafkaOf('confluent', { brokers: viaBridge }).producer({ kafkaJS: { acks: -1, ...options }, 'linger.ms': 0, ...SHORT, ...raw }),
  kafkajs: (options) => kafkaOf('kafkajs', { brokers: viaBridge, requestTimeout: 1000 }).producer(options),
};
let made = 0;
// 첫 전송에 드는 준비(메타데이터, 프로듀서 번호)를 먼저 끝내, 버리는 규칙이 보려는 전송에만 듣게 한다.
const ready = async (client, options, raw) => {
  const topic = `retries-${process.pid}-${Date.now()}-${made += 1}`;
  await createTopic(topic);
  const producer = makers[client](options, raw);
  await producer.connect();
  await producer.send({ topic, messages: [{ key: 'warm', value: '준비' }] });
  const send = async (value) => (await outcome(producer.send({ topic, messages: [{ key: '900001', value }] }))).ok;
  const log = async () => (await readAll(topic)).map(({ value }) => value).filter((value) => value !== '준비');
  return { producer, send, log, topic };
};
const requests = () => bridge.counts['request:Produce'] ?? 0;
const finish = async (producer, rule) => {
  bridge.passAll();
  if (rule.hit === 0) throw new Error('버린 것이 없음');
  await Promise.race([producer.disconnect().catch(() => {}), sleep(300)]);
};
const drops = { response: () => bridge.dropResponse('Produce'), request: () => bridge.dropRequest('Produce') };

const one = async (client, lost, options) => {
  const { producer, send, log } = await ready(client, options);
  const rule = drops[lost]();
  const ok = await send('결제완료');
  await finish(producer, rule);
  return { ok: [ok], log: await log() };
};
// 앞 메시지의 응답을 기다리는 사이에 뒤 메시지를 보낸다. 앞의 것만 버린다.
const pair = async (client, lost, options) => {
  const { producer, send, log } = await ready(client, options);
  const from = requests();
  const rule = drops[lost]();
  const first = send('주문생성');
  await waitUntil(() => requests() > from, '앞 요청이 나감');
  const ok = await Promise.all([first, send('결제완료')]);
  await finish(producer, rule);
  return { ok, log: await log() };
};
// 뒤 메시지를 앞 메시지의 응답을 받은 뒤에 보낸다.
const turns = async (client, lost, options) => {
  const { producer, send, log } = await ready(client, options);
  const rule = drops[lost]();
  const ok = [await send('주문생성'), await send('결제완료')];
  await finish(producer, rule);
  return { ok, log: await log() };
};
const compare = async (work, lost, clients = ['confluent', 'kafkajs']) => {
  const seen = {};
  for (const client of clients) for (const idempotent of [false, true]) seen[`${client}-${idempotent ? 'on' : 'off'}`] = await work(client, lost, { idempotent });
  return seen;
};

const scenes = {
  duplicate: () => compare(one, 'response'),
  reorder: () => compare(pair, 'request'),
  overwritten: () => compare(pair, 'response'),
  turns: () => compare(turns, 'response', ['kafkajs']),
  single: async () => ({
    confluent: await pair('confluent', 'request', { idempotent: false, maxInFlightRequests: 1 }),
    kafkajsRequest: await pair('kafkajs', 'request', { idempotent: true, maxInFlightRequests: 1 }),
    kafkajsResponse: await pair('kafkajs', 'response', { idempotent: true, maxInFlightRequests: 1 }),
  }),
  // 실패를 받은 애플리케이션이 다시 보내는 경우와, 프로듀서를 새로 만들어 다시 보내는 경우
  resend: async () => {
    const { producer, send, log, topic } = await ready('confluent', { idempotent: true }, { 'message.timeout.ms': 2500 });
    const rule = bridge.dropResponse('Produce', { times: 100, cut: true });
    const first = await send('결제완료');
    bridge.passAll();
    const left = await log();
    const again = await send('결제완료');
    await finish(producer, rule);
    const both = await log();
    const next = makers.confluent({ idempotent: true });
    await next.connect();
    await next.send({ topic, messages: [{ key: '900001', value: '결제완료' }] });
    await next.disconnect();
    return { first, left, again, both, restarted: await log() };
  },
  manuscript: async () => {
    const topic = 'order-events';
    await createTopic(topic);
    const { producer } = await openChapter('kafka/04-producer-retries').evaluate('멱등 프로듀서로 보내기', { kafka: kafkaOf('confluent', { brokers: viaBridge }), order: { id: '900001' } }, ['producer']);
    const seen = (await readAll(topic)).map(({ key, value }) => [key, value]);
    await producer.disconnect();
    return seen;
  },
  // 응답을 기다리지 않고 끝난 프로세스가 남긴 것
  exit: async () => {
    const seen = {};
    for (const waits of ['no', 'await']) {
      const topic = `exit-${waits}`;
      await createTopic(topic);
      await startWorker(new URL('./sender.mjs', import.meta.url), [topic, waits]).exited;
      seen[waits] = (await readAll(topic)).map(({ value }) => value);
    }
    return seen;
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
