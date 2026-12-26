import { Resolver } from 'node:dns/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { AUTH, DEGRADED, PRIMARY, RECORDS, RESOLVER, SECONDARY } from './config.mjs';
import { status } from './http.mjs';

const FAIL_AT = 7;
const BOTH_AT = 45;
const END_AT = 58;
const NAMES = { [PRIMARY]: '서울', [DEGRADED]: '서울', [SECONDARY]: '도쿄' };

const resolverAt = (ip) => {
  const resolver = new Resolver({ timeout: 500, tries: 1 });
  resolver.setServers([ip]);
  return async (name) => {
    const [address] = await resolver.resolve4(`${name}.shop.example`);
    return address;
  };
};
const cached = resolverAt(RESOLVER);
const authoritative = resolverAt(AUTH);

const waitFor = async (label, check) => {
  for (let tries = 0; tries < 50; tries += 1) {
    if (await check().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`준비되지 않음: ${label}`);
};

for (const ip of [PRIMARY, DEGRADED, SECONDARY])
  await waitFor(ip, async () => (await status(`http://${ip}:8080/products`)) === 200);
await waitFor('권한 서버', async () => (await authoritative('base')) === PRIMARY);
await waitFor('확인 프로그램', async () => (await status('http://checker:9000/')) === 200);

const rows = Object.fromEntries(RECORDS.map((r) => [r.name, []]));
await status('http://checker:9000/start');
const start = Date.now();
const elapsed = () => (Date.now() - start) / 1000;
const until = (second) => sleep(Math.max(0, start + second * 1000 - Date.now()));

const inject = async (second, ip, fault) => {
  await until(second);
  await status(`http://${ip}:9000${fault}`);
  console.log(`-- ${elapsed().toFixed(1)}초: ${NAMES[ip]} ${fault}`);
};

// 한 번의 상품 조회: 캐시 리졸버로 주소를 받아 새 연결로 보낸다. DNS 오류도 결과로 남긴다.
const lookup = (resolve, name) => resolve(name).catch((error) => error.code);

const browse = async (name) => {
  const at = elapsed();
  const [ip, answer] = await Promise.all([lookup(cached, name), lookup(authoritative, name)]);
  const code = NAMES[ip] ? await status(`http://${ip}:8080/products`) : ip;
  return { at, to: NAMES[ip] ?? ip, code, ok: code === 200, auth: NAMES[answer] ?? answer };
};

const faults = [
  inject(FAIL_AT, PRIMARY, '/die'),
  inject(FAIL_AT, DEGRADED, '/db-down'),
  inject(BOTH_AT, SECONDARY, '/die'),
];

console.log(`Node.js ${process.version}, ${FAIL_AT}초에 서울 장애, ${BOTH_AT}초에 도쿄도 종료`);
for (let second = 0; second <= END_AT; second += 1) {
  await until(second);
  await Promise.all(RECORDS.map(async (r) => rows[r.name].push(await browse(r.name))));
}
await Promise.all(faults);

const since = (row) => (row ? `${Math.round(row.at - FAIL_AT)}초` : '없음');
const failedOf = (list) => list.filter((r) => !r.ok);

console.log('기준: 간격 2초, 임계값 3, TTL 10초');
console.log('앞의 셋은 서버 종료, 뒤의 둘은 DB 고장');
console.log('\n설정\t답이 도쿄로\t요청이 도쿄로\t실패');
for (const { name, label } of RECORDS) {
  const after = rows[name].filter((r) => r.at >= FAIL_AT + 0.5 && r.at < BOTH_AT);
  const first = (key) => since(after.find((r) => r[key] === '도쿄'));
  console.log([label, first('auth'), first('to'), `${failedOf(after).length}/${after.length}`].join('\t'));
}
const reasons = Object.values(rows).flat().filter((r) => r.at < BOTH_AT);
console.log(`\n실패 이유: ${[...new Set(failedOf(reasons).map((r) => r.code))].sort().join(', ')}`);

const last = rows.base.at(-1);
console.log(`둘 다 죽은 뒤 기준: 답은 ${last.auth}, 요청은 ${last.code}`);
process.exit(0);
