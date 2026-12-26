import { BODY_LIMIT, BODY_RULESETS, IP_KEYS, RULESETS, ipRules } from './rulesets.mjs';
import { send, startApp, startCdn, startWaf, stop } from './servers.mjs';

const REVIEW = { video: '<iframe src="https://video.example.com/v/1"></iframe>', text: '배송이 빨랐어요' };
const REQUESTS = [
  { name: '영상 리뷰', path: '/api/reviews', body: REVIEW.video },
  { name: '글 리뷰', path: '/api/reviews', body: REVIEW.text },
  { name: '프로필', path: '/api/profile', body: REVIEW.video },
];

const row = (cells) => console.log(cells.join('\t'));

const describe = (status, result) => {
  if (result.action === 'BLOCK') return `${status}`;
  return result.counted.length ? `${status} (${result.counted.length})` : `${status}`;
};

const runRuleset = async ({ rules }) => {
  const app = await startApp();
  const logs = [];
  const waf = await startWaf({ upstreamPort: app.port, rules: () => rules, log: (_, result) => logs.push({ result }) });
  const cells = [];
  for (const { path, body } of REQUESTS) {
    const { status } = await send({ port: waf.port, method: 'POST', path, body });
    cells.push(describe(status, logs.at(-1).result));
  }
  stop(waf, app);
  return { cells, arrived: app.received.length, logs };
};

// COUNT로 맞은 규칙을 먼저, 평가를 끝낸 규칙을 마지막 줄에 적는다.
const logRows = ({ result }) => [...result.counted.map((name) => ['COUNT', name]), [result.action, result.rule]];

const rules = async () => {
  row(['설정', ...REQUESTS.map((r) => r.name), '도착']);
  const results = [];
  for (const ruleset of RULESETS) results.push({ ...(await runRuleset(ruleset)), name: ruleset.name });
  results.forEach(({ name, cells, arrived }) => row([name, ...cells, `${arrived}/3`]));
  console.log('\n프로필 요청의 평가 기록\n');
  row(['설정', '동작', '규칙']);
  [results[0], results[2], results[3]].forEach(({ name, logs }) =>
    logRows(logs[2]).forEach((cells) => row([name[0], ...cells])),
  );
};

const VIEWERS = [
  { name: 'A(30건)', ip: '127.0.1.1', total: 30 },
  { name: 'B(5건)', ip: '127.0.1.2', total: 5 },
  { name: 'C(5건)', ip: '127.0.1.3', total: 5 },
];

// 세 사용자가 번갈아 보낸다. 순서가 고정돼야 결과가 재현된다.
const turns = () =>
  Array.from({ length: 30 }, (_, i) => VIEWERS.filter((v) => i < v.total)).flat();

const runKey = async ({ keyOf }) => {
  const app = await startApp();
  const limits = ipRules(keyOf);
  const waf = await startWaf({ upstreamPort: app.port, rules: () => limits });
  const cdn = await startCdn({ upstreamPort: waf.port, edgeIp: '127.0.2.1' });
  const blocked = new Map(VIEWERS.map((v) => [v.ip, 0]));
  for (const viewer of turns()) {
    const { status } = await send({ port: cdn.port, path: '/api/products', localAddress: viewer.ip });
    if (status !== 200 && status !== 403) throw new Error(`예상 밖의 상태 ${status}`);
    blocked.set(viewer.ip, blocked.get(viewer.ip) + Number(status === 403));
  }
  stop(cdn, waf, app);
  return VIEWERS.map((v) => `${v.total - blocked.get(v.ip)} / ${blocked.get(v.ip)}`);
};

const ip = async () => {
  console.log('제한 60초에 10건, 칸은 "통과 / 차단"\n');
  row(['집계 키', ...VIEWERS.map((v) => v.name)]);
  for (const key of IP_KEYS) row([key.name, ...(await runKey(key))]);
};

const KB = 1024;
const fill = (size) => 'a'.repeat(size);
const tagFirst = (size) => REVIEW.video + fill(size - REVIEW.video.length);
const tagLast = (size) => fill(size - REVIEW.video.length) + REVIEW.video;

const BODY_REQUESTS = [
  { name: '리뷰 12KB', path: '/api/reviews', body: fill(12 * KB) },
  { name: '프로필 12KB', path: '/api/profile', body: fill(12 * KB) },
  { name: '리뷰 20KB, 태그 앞', path: '/api/reviews', body: tagFirst(20 * KB) },
  { name: '리뷰 20KB, 태그 끝', path: '/api/reviews', body: tagLast(20 * KB) },
];

// 어떤 본문이 막히고, 통과했다면 몇 바이트를 검사하지 못했는지 본다.
const runBody = async (ruleset, { path, body }) => {
  const app = await startApp();
  const logs = [];
  const waf = await startWaf({ upstreamPort: app.port, bodyLimit: BODY_LIMIT, rules: () => ruleset.rules, log: (seen) => logs.push(seen) });
  const { status } = await send({ port: waf.port, method: 'POST', path, body });
  stop(waf, app);
  const missed = logs[0].bodyBytes - logs[0].inspectedBytes;
  if (status !== 200) return `${status}`;
  if (app.received[0].bytes !== body.length) throw new Error('앱이 받은 본문의 크기가 다름');
  return missed ? `${status} (${missed / KB}KB 미검사)` : `${status}`;
};

const body = async () => {
  console.log(`검사 한도 ${BODY_LIMIT / KB}KB, 크기 규칙 기준 8KB\n`);
  row(['설정', ...BODY_REQUESTS.map((r) => r.name)]);
  for (const ruleset of BODY_RULESETS) {
    const cells = [];
    for (const request of BODY_REQUESTS) cells.push(await runBody(ruleset, request));
    row([ruleset.name, ...cells]);
  }
};

const scenario = { rules, ip, body }[process.argv[2] ?? 'rules'];
if (!scenario) throw new Error('사용법: node lab.mjs rules|ip|body');
console.log(`Node.js ${process.version}`);
await scenario();
