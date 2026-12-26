import { renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { AUTH, RECORDS, SECONDARY } from './config.mjs';
import { choose, createStatus, runCheck } from './failover.mjs';
import { status } from './http.mjs';

const state = new Map(RECORDS.map((r) => [r.name, { primary: true, secondary: true }]));
const ZONE = '/zone/db.shop.example';
let serial = 0;

const answer = (record) => {
  const { primary, secondary } = state.get(record.name);
  return choose(primary, secondary) === 'primary' ? record.primary : SECONDARY;
};

const writeZone = () => {
  serial += 1;
  writeFileSync(
    `${ZONE}.tmp`,
    [
      '$ORIGIN shop.example.',
      // 캐시 시간은 응답에 실린 레코드 중 가장 짧은 TTL이라 NS·SOA는 길게 둔다.
      `@ 300 IN SOA ns admin ${serial} 3600 600 86400 30`,
      '@ 300 IN NS ns',
      `ns 300 IN A ${AUTH}`,
      ...RECORDS.map((r) => `${r.name} ${r.ttl} IN A ${answer(r)}`),
      '',
    ].join('\n'),
  );
  renameSync(`${ZONE}.tmp`, ZONE); // 쓰다 만 파일을 CoreDNS가 읽지 않게 한다
};

const watch = (record, role, ip) => {
  const judge = createStatus(record.threshold);
  const report = (passed) => {
    const healthy = judge(passed);
    if (healthy === state.get(record.name)[role]) return;
    state.get(record.name)[role] = healthy;
    writeZone();
  };
  return runCheck({
    probe: async () => (await status(`http://${ip}:8080${record.path}`)) === 200,
    sleep,
    intervalMs: record.intervalSec * 1000,
    report,
    alive: () => true,
  });
};

const start = () =>
  RECORDS.forEach((record) => {
    watch(record, 'primary', record.primary);
    watch(record, 'secondary', SECONDARY);
  });

writeZone();

// 부하 프로그램이 부를 때 확인을 시작해, 실행마다 시점이 같게 한다.
createServer((req, res) => {
  res.end('ok');
  if (req.url === '/start') start();
}).listen(9000);
