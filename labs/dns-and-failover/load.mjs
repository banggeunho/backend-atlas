import { lookup, Resolver } from 'node:dns/promises';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { waitFor, waitForServers } from './ready.mjs';
import { NEW, OLD, writeZone } from './zone.mjs';

const CHANGE_AT = 4;
const END_AT = 39;
const MAX_LIFETIME_MS = 19_000;

await waitForServers();
const resolver = new Resolver();
resolver.setServers([(await lookup('resolver')).address]);

// 운영체제 설정 대신 실험용 재귀 리졸버에 묻는 lookup
const viaResolver = (host, options, callback) =>
  resolver.resolve4(host).then(
    ([address]) =>
      options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
    callback,
  );

const born = new WeakMap();

// 응답마다 그 요청이 쓴 소켓을 함께 돌려준다.
const get = (agent) =>
  new Promise((resolve, reject) => {
    const req = http.get('http://api.shop.example:8080/', { agent, lookup: viaResolver }, (res) => {
      const { socket } = res;
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ body, socket }));
    });
    req.on('socket', (s) => {
      if (!born.has(s)) born.set(s, Date.now());
    });
    req.on('error', reject);
  });

const fresh = async () => (await get(false)).body;

const pooled = () => {
  const agent = new http.Agent({ keepAlive: true });
  return async () => (await get(agent)).body;
};

// 요청을 하나씩 보낼 때만 안전하다.
const recycled = (maxLifetimeMs) => {
  const agent = new http.Agent({ keepAlive: true });
  return async () => {
    const { body, socket } = await get(agent);
    if (Date.now() - born.get(socket) >= maxLifetimeMs) socket.destroy();
    return body;
  };
};

const resolved = async (name) => {
  try {
    const [{ address, ttl }] = await resolver.resolve4(name, { ttl: true });
    return `${address === OLD ? 'old' : 'new'}(${ttl})`;
  } catch (error) {
    return error.code;
  }
};

const clients = { fresh, pooled: pooled(), recycled: recycled(MAX_LIFETIME_MS) };
const seen = { fresh: [], pooled: [], recycled: [] };
let added;

// 이 조회가 리졸버 캐시를 채운다. new.shop.example은 아직 없는 이름이다.
let primed;
await waitFor('리졸버', async () => {
  primed = [await resolved('api.shop.example'), await resolved('new.shop.example')];
  return primed[0].startsWith('old') && primed[1] === 'ENOTFOUND';
});
const start = Date.now();
const until = (second) => sleep(start + second * 1000 - Date.now());
const elapsed = () => ((Date.now() - start) / 1000).toFixed(1);

console.log(`Node.js ${process.version}, api의 TTL 10초, ${CHANGE_AT}초에 레코드 변경 예정`);
console.log(`준비 확인: 두 서버 응답, 리졸버의 api ${primed[0]}, new ${primed[1]}`);
console.log('예정\t경과\t매번 새 연결\t연결 재사용\t수명 19초\t리졸버의 답\t새 이름');

const change = until(CHANGE_AT).then(() => {
  writeZone({ serial: 2, api: NEW, extra: [`new 10 IN A ${NEW}`] });
  console.log(`-- 경과 ${elapsed()}초: api를 새 서버로 바꾸고 new.shop.example 추가 --`);
});

for (let second = 1; second <= END_AT; second += 2) {
  await until(second);
  const at = elapsed();
  const row = {};
  for (const [kind, request] of Object.entries(clients)) {
    row[kind] = await request();
    seen[kind].push({ second, at, server: row[kind] });
  }
  const newName = await resolved('new.shop.example');
  if (!added && newName.startsWith('new')) added = { second, at };
  console.log([second, at, ...Object.values(row), await resolved('api.shop.example'), newName].join('\t'));
}
await change;

const when = (r) => (r ? `${r.second}초 회차(경과 ${r.at}초)` : `${END_AT}초까지 없음`);
console.log('\n클라이언트\t새 서버 첫 관찰\t변경 뒤 옛 서버 응답');
const names = { fresh: '매번 새 연결', pooled: '연결 재사용', recycled: '수명 19초' };
for (const [kind, rows] of Object.entries(seen)) {
  const stale = rows.filter((r) => r.second > CHANGE_AT && r.server === 'old').length;
  const after = rows.filter((r) => r.second > CHANGE_AT).length;
  console.log(`${names[kind]}\t${when(rows.find((r) => r.server === 'new'))}\t${stale} / ${after}`);
}
console.log(`new.shop.example 첫 관찰: ${when(added)}`);
process.exit(0);
