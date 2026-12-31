// 클라이언트와 브로커 사이의 프록시. 고른 요청의 응답만 버리거나, 요청을 버리거나, 연결을 끊는다.
import net from 'node:net';
import { API, createMatcher, createSplitter } from './frames.mjs';
import { BRIDGE_BASE, PORTS, REPLICA_BASE } from './settings.mjs';

const checkApi = (api) => {
  if (!(api in API)) throw new Error(`모르는 요청: ${api}`);
};
// 규칙 하나는 정한 횟수만큼 듣고 꺼진다. cut이면 버린 뒤 연결까지 끊어 클라이언트가 바로 알게 한다.
const createRules = () => {
  const rules = [];
  const spend = (side, api) => {
    const rule = rules.find((r) => r.side === side && r.api === api && r.times > 0);
    if (rule) { rule.times -= 1; rule.hit += 1; }
    return rule;
  };
  const add = (side, api, { times = 1, cut = false } = {}) => {
    checkApi(api);
    const rule = { side, api, times, cut, hit: 0 };
    rules.push(rule);
    return rule;
  };
  return { spend, add, clear: () => rules.splice(0) };
};

const pipe = (from, to, { name, side, rules, seen, close }) => {
  const split = createSplitter();
  const pass = (frame) => {
    const api = name(frame);
    seen(side, api);
    const rule = rules.spend(side, api);
    if (!rule) return to.write(frame);
    return rule.cut && close();
  };
  from.on('data', (chunk) => split(chunk).forEach(pass));
};

// target과 port는 시험에서 가짜 서버로 바꿀 수 있게 받는다.
export const openBridge = async ({ index = 1, target = { host: `b${index}`, port: PORTS.bridge }, port = BRIDGE_BASE + index, listenOn = '127.0.0.1' } = {}) => {
  const [pairs, rules, counts] = [new Set(), createRules(), {}];
  const seen = (side, api) => { counts[`${side}:${api}`] = (counts[`${side}:${api}`] ?? 0) + 1; };
  const server = net.createServer((client) => {
    const broker = net.connect(target.port, target.host);
    const [pair, matcher] = [[client, broker], createMatcher()];
    const close = () => { pair.forEach((socket) => socket.destroy()); pairs.delete(pair); };
    pairs.add(pair);
    pipe(client, broker, { name: matcher.request, side: 'request', rules, seen, close });
    pipe(broker, client, { name: matcher.response, side: 'response', rules, seen, close });
    pair.forEach((socket) => socket.setNoDelay(true).on('error', () => {}).on('close', close));
  });
  const listen = (at) => new Promise((resolve, reject) => { server.once('error', reject).listen(at, listenOn, resolve); });
  await listen(port);
  const at = server.address().port;
  const cut = () => [...pairs].flat().forEach((socket) => socket.destroy());
  return {
    address: `127.0.0.1:${at}`,
    counts,
    // 돌려주는 규칙의 hit로 정말 버렸는지 확인한다.
    dropResponse: (api, options) => rules.add('response', api, options),
    dropRequest: (api, options) => rules.add('request', api, options),
    passAll: rules.clear,
    cut,
    refuse: () => { server.close(); cut(); },
    accept: () => listen(at),
    close: () => { server.close(); cut(); },
  };
};

// 브로커 사이의 복제가 지나는 프록시. startLab에 replicaBridge: true를 준 실습에서 가장 먼저 연다.
// refuse()로 막으면 그 브로커에서 가져가는 팔로워만 뒤처진다. 돌려주는 배열의 0번이 b1이다.
export const openReplicaBridges = (count) => Promise.all(Array.from({ length: count }, (_, i) =>
  openBridge({ target: { host: `b${i + 1}`, port: PORTS.replica }, port: REPLICA_BASE + i + 1, listenOn: '0.0.0.0' })));
