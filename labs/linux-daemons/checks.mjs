// systemd의 동작을 하나씩 확인한다. check.sh, reboot.sh, timer.sh가 컨테이너 안에서 부른다.
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { reload, run, show, writeUnit } from './systemd.mjs';

const ETC = '/etc/systemd/system';
const STAY = 'ExecStart=/bin/sleep infinity';
const print = (...cells) => console.log(cells.join('\t'));
const isActive = (unit) => show(unit, 'ActiveState').ActiveState === 'active';
const startedAt = (unit, name) => Number(show(unit, name)[name]) / 1e6;

// 1. 등록한 방법에 따라 다시 켰을 때 떠 있는지
const REGISTERED = [
  { unit: 'only-start', label: 'start만', restart: 'no', actions: [['start']] },
  { unit: 'start-always', label: 'start + Restart=always', restart: 'always', actions: [['start']] },
  { unit: 'only-enable', label: 'enable만', restart: 'no', actions: [['enable']] },
  { unit: 'enable-now', label: 'enable --now', restart: 'no', actions: [['enable', '--now']] },
];

const register = () => {
  for (const { unit, restart } of REGISTERED) {
    writeUnit(`${unit}.service`, { Service: [STAY, `Restart=${restart}`], Install: ['WantedBy=multi-user.target'] }, ETC);
  }
  reload();
  for (const { unit, actions } of REGISTERED) for (const action of actions) run('systemctl', [...action, unit]);
};

const registered = () => {
  for (const { unit, label } of REGISTERED) print(unit, label, isActive(unit) ? '실행 중' : '꺼짐');
};

// 2. 의존과 순서. DB는 준비에 2초 걸리고, 실패하는 DB는 2초 뒤 1로 끝난다.
const RELATIONS = [['Wants'], ['After'], ['Wants', 'After'], ['Requires'], ['Requires', 'After']];

const relate = async (kinds, good) => {
  const name = `${kinds.join('-').toLowerCase()}-${good ? 'good' : 'bad'}`;
  const db = `db-${name}.service`;
  const app = `app-${name}.service`;
  writeUnit(db, { Service: ['Type=oneshot', 'RemainAfterExit=yes', `ExecStart=/bin/sh -c 'sleep 2; exit ${good ? 0 : 1}'`] });
  writeUnit(app, { Unit: kinds.map((kind) => `${kind}=${db}`), Service: [STAY] });
  reload();
  const clock = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
  run('systemctl', ['start', '--no-block', app]);
  await sleep(3_000);
  const waited = startedAt(app, 'ExecMainStartTimestampMonotonic') - clock;
  return { pulled: startedAt(db, 'InactiveExitTimestampMonotonic') > 0, active: isActive(app), waited };
};

export const relationRow = (kinds, good, bad) => {
  const name = kinds.join(' + ');
  if (!good.active || !(good.waited >= 0)) throw new Error(`${name}: 정산이 시작하지 않아 때를 잴 수 없음`);
  return [name, good.pulled ? '예' : '아니오', `${good.waited.toFixed(1)}초`, bad.active ? '정산은 시작함' : '정산도 시작 안 함'];
};

const relation = async () => {
  print('적은 것', 'DB도 시작함', '정산이 시작한 때', 'DB가 시작에 실패하면');
  for (const kinds of RELATIONS) {
    const good = await relate(kinds, true);
    const bad = await relate(kinds, false);
    print(...relationRow(kinds, good, bad));
  }
};

// 3. Type마다 systemctl start가 언제 무엇을 돌려주는지. 프로그램은 2초 뒤에 준비된다.
const PROGRAMS = {
  simple: 'sleep 2; exec sleep 60',
  exec: 'sleep 2; exec sleep 60',
  notify: 'sleep 2; systemd-notify --ready; exec sleep 60',
  oneshot: 'sleep 2',
};

const types = () => {
  print('Type', 'start가 돌아온 때', '실행 파일이 없을 때 start');
  for (const [type, script] of Object.entries(PROGRAMS)) {
    writeUnit(`type-${type}.service`, { Service: [`Type=${type}`, 'NotifyAccess=all', `ExecStart=/bin/sh -c '${script}'`] });
    writeUnit(`missing-${type}.service`, { Service: [`Type=${type}`, 'ExecStart=/opt/settle/missing'] });
  }
  reload();
  for (const type of Object.keys(PROGRAMS)) {
    const from = performance.now();
    run('systemctl', ['start', `type-${type}`]);
    const took = (performance.now() - from) / 1000;
    const missing = run('systemctl', ['start', `missing-${type}`], { check: false });
    print(type, `${took.toFixed(1)}초`, missing.status === 0 ? '성공(0)' : `실패(${missing.status})`);
  }
};

// 4. 끝난 방법마다 다시 시작하는지
const ENDINGS = [
  { id: 'zero', label: '코드 0으로 끝남', script: 'sleep 1; exit 0' },
  { id: 'one', label: '코드 1로 끝남', script: 'sleep 1; exit 1' },
  { id: 'kill', label: 'SIGKILL을 받음', script: 'sleep 1; kill -9 $$$$' },
  { id: 'term', label: 'SIGTERM으로 죽음', script: 'sleep 1; kill -15 $$$$' },
  { id: 'code143', label: 'SIGTERM을 받고 코드 143으로 끝남', script: 'trap "exit 143" TERM; sleep 1; kill -15 $$$$; sleep 9' },
  { id: 'stop', label: 'systemctl stop', script: 'exec sleep 60', stop: true },
];
const POLICIES = ['on-failure', 'always'];

export const endingResult = ({ NRestarts, ActiveState }) => {
  if (Number(NRestarts) > 0) return '다시 시작';
  if (!['inactive', 'failed'].includes(ActiveState)) throw new Error(`아직 끝나지 않음(${ActiveState})`);
  return '꺼진 채';
};

const exits = async () => {
  const unitOf = (ending, policy) => `end-${ending.id}-${policy}`;
  const pairs = ENDINGS.flatMap((ending) => POLICIES.map((policy) => ({ ending, policy, unit: unitOf(ending, policy) })));
  for (const { ending, policy, unit } of pairs) {
    writeUnit(`${unit}.service`, { Service: [`Restart=${policy}`, `ExecStart=/bin/sh -c '${ending.script}'`] });
  }
  reload();
  for (const { unit } of pairs) run('systemctl', ['start', unit]);
  for (const { unit } of pairs.filter((p) => p.ending.stop)) run('systemctl', ['stop', unit]);
  await sleep(2_500);
  print('끝난 방법', ...POLICIES);
  for (const ending of ENDINGS) {
    print(ending.label, ...POLICIES.map((policy) => endingResult(show(unitOf(ending, policy), 'NRestarts', 'ActiveState'))));
  }
};

// 5. 유닛에 적은 한도가 프로세스에 어떻게 걸리는지
const LIMITED = [
  ['limit-plain', '적지 않음'],
  ['limit-set', '한도를 적음'],
  ['limit-node-plain', 'Node.js, 적지 않음'],
  ['limit-node-set', 'Node.js, 한도를 적음'],
];

const limits = async () => {
  const wide = ['LimitNOFILE=65536', 'MemoryMax=64M', 'MemorySwapMax=0'];
  const grow = "ExecStart=/usr/local/bin/node -e 'const a=[];setInterval(()=>a.push(Buffer.alloc(8<<20,1)),50)'";
  const node = "ExecStart=/usr/local/bin/node -e 'setInterval(()=>{},60000)'"; // 스스로 soft를 hard까지 올린다
  writeUnit('limit-plain.service', { Service: [STAY] });
  writeUnit('limit-set.service', { Service: [STAY, ...wide] });
  writeUnit('limit-node-plain.service', { Service: [node] });
  writeUnit('limit-node-set.service', { Service: [node, ...wide] });
  writeUnit('limit-grow.service', { Service: [grow, ...wide] });
  reload();
  print('유닛', '파일 한도(soft/hard)', 'memory.max');
  for (const [unit, label] of LIMITED) {
    run('systemctl', ['start', unit]);
    await sleep(1_000);
    const { MainPID, ControlGroup } = show(unit, 'MainPID', 'ControlGroup');
    const files = readFileSync(`/proc/${MainPID}/limits`, 'utf8').match(/^Max open files\s+(\S+)\s+(\S+)/m);
    const memory = `/sys/fs/cgroup${ControlGroup}/memory.max`;
    print(label, `${files[1]} / ${files[2]}`, existsSync(memory) ? readFileSync(memory, 'utf8').trim() : '파일 없음');
  }
  run('systemctl', ['start', 'limit-grow']);
  await sleep(4_000);
  print('64MiB를 넘긴 유닛', show('limit-grow', 'Result').Result, show('limit-grow', 'ActiveState').ActiveState);
};

// 6. 꺼진 동안 놓친 타이머. 한 번 돌 때마다 시각을 파일에 적는다.
const TIMERS = [
  { id: 'skip', label: 'Persistent=false', persistent: 'false' },
  { id: 'catch', label: 'Persistent=true', persistent: 'true' },
];
const logOf = (id) => `/var/lib/timer-${id}.log`;

const timers = () => {
  for (const { id, persistent } of TIMERS) {
    writeUnit(`every-${id}.service`, { Service: ['Type=oneshot', `ExecStart=/bin/sh -c 'date +%%s.%%3N >> ${logOf(id)}'`] }, ETC);
    writeUnit(`every-${id}.timer`, {
      Timer: ['OnCalendar=*:*:0/10', 'AccuracySec=100ms', `Persistent=${persistent}`],
      Install: ['WantedBy=timers.target'],
    }, ETC);
  }
  reload();
  for (const { id } of TIMERS) run('systemctl', ['enable', '--now', `every-${id}.timer`]);
};

export const splitRuns = (times, stopped, started) => {
  const every = 10;
  const isScheduled = (t) => t % every < 0.9;
  const after = times.filter((t) => t >= started);
  return {
    before: times.filter((t) => t < stopped).length,
    missed: Math.floor(started / every) - Math.floor(stopped / every),
    caughtUp: after.filter((t) => !isScheduled(t)).length,
    scheduled: after.filter(isScheduled).length,
  };
};

const ran = (stopped, started) => {
  print('타이머', '끄기 전', '꺼진 동안의 예약', '켜자마자', '그 뒤 정각에');
  for (const { id, label } of TIMERS) {
    const times = readFileSync(logOf(id), 'utf8').trim().split('\n').map(Number);
    const row = splitRuns(times, Number(stopped), Number(started));
    print(label, `${row.before}번`, `${row.missed}번`, `${row.caughtUp}번`, `${row.scheduled}번`);
  }
};

// 7. 놓친 예약으로 실행된 마감이 실패했을 때. 준비 파일이 생기기 전에는 1로 끝난다.
const CLOSINGS = [
  { id: 'once', label: '재시도를 적지 않음', lines: [] },
  { id: 'again', label: 'Restart=on-failure', lines: ['Restart=on-failure', 'RestartSec=2'] },
];
const READY = '/run/db-ready';

export const closingRow = (label, { NRestarts, Result, ActiveState }) => {
  if (ActiveState !== 'inactive' && ActiveState !== 'failed') throw new Error(`${label}: 아직 끝나지 않음(${ActiveState})`);
  return [label, `${Number(NRestarts) + 1}번`, Result === 'success' ? '성공' : `실패(${Result})`];
};

const closing = async () => {
  mkdirSync('/var/lib/systemd/timers', { recursive: true });
  const twoDaysAgo = Date.now() / 1000 - 2 * 86_400;
  for (const { id, lines } of CLOSINGS) {
    writeUnit(`close-${id}.service`, { Service: ['Type=oneshot', `ExecStart=/bin/sh -c 'test -e ${READY}'`, ...lines] });
    writeUnit(`close-${id}.timer`, { Timer: ['OnCalendar=*-*-* 03:00:00 Asia/Seoul', 'Persistent=true'] });
    const stamp = `/var/lib/systemd/timers/stamp-close-${id}.timer`;
    writeFileSync(stamp, '');
    utimesSync(stamp, twoDaysAgo, twoDaysAgo);
  }
  reload();
  for (const { id } of CLOSINGS) run('systemctl', ['start', `close-${id}.timer`]);
  await sleep(5_000);
  for (const { id } of CLOSINGS) if (!(startedAt(`close-${id}.service`, 'InactiveExitTimestampMonotonic') > 0)) throw new Error(`${id}: 타이머가 띄우지 않음`);
  writeFileSync(READY, '');
  await sleep(6_000);
  print('마감 서비스', '실행한 횟수', '마지막 결과');
  for (const { id, label } of CLOSINGS) print(...closingRow(label, show(`close-${id}.service`, 'NRestarts', 'Result', 'ActiveState')));
};

const CHECKS = { register, registered, relation, types, exits, limits, timers, ran, closing };

const main = async ([name, ...rest]) => {
  if (!CHECKS[name]) throw new Error(`없는 확인: ${name}. ${Object.keys(CHECKS).join(', ')} 가운데 고른다`);
  await CHECKS[name](...rest);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
