// 브로커 1~3대, Node.js 컨테이너, 필요하면 PostgreSQL을 띄우고 치운다. 호스트에서 쓴다.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { APP, APP_HOST, DB_IMAGE, IMAGES, CONTROLLER, brokerEnv, checkOptions, controllerEnv, describeBrokers } from './settings.mjs';

const LABS = fileURLToPath(new URL('../', import.meta.url));
const CONTENT = fileURLToPath(new URL('../../content/', import.meta.url));
const MODULES = fileURLToPath(new URL('./node_modules/', import.meta.url));
const NATIVE = fileURLToPath(new URL('./node_modules/@confluentinc/kafka-javascript/build/Release/', import.meta.url));
const TIMED_OUT = [124, 143];
const HOST_REQUEST = /^@@host (\w+) (\d+)$/;
const READY = /Kafka Server started/;

export const runDocker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const flags = (option, values) => Object.entries(values).flatMap(([key, value]) => [option, `${key}=${value}`]);
const box = (name, network, memory, pids) => ['create', '--name', name, '--network', network, '--memory', `${memory}m`, '--memory-swap', `${memory}m`, '--pids-limit', String(pids)];

const checkPackages = () => {
  if (!existsSync(MODULES)) throw new Error('패키지가 없음: labs/kafka-common에서 npm ci --ignore-scripts를 먼저 실행');
  if (!existsSync(NATIVE)) throw new Error('네이티브 바이너리가 없음: labs/kafka-common에서 npm run native를 먼저 실행');
};

const createBroker = (docker, name, network, broker, lifetime) =>
  docker(...box(name, network, broker.memory, 256), '--network-alias', broker.host, ...flags('-e', brokerEnv(broker)), broker.image,
    'timeout', String(lifetime), '/etc/kafka/docker/run');

const createController = (docker, name, network, controller, lifetime) =>
  docker(...box(name, network, controller.memory, 256), '--network-alias', CONTROLLER.host, ...flags('-e', controllerEnv(controller)), IMAGES.native,
    'timeout', String(lifetime), '/etc/kafka/docker/run');

const createDb = (docker, name, network, { memory, image = DB_IMAGE, settings = {} }, lifetime) =>
  docker(...box(name, network, memory, 128), '--network-alias', 'db', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image,
    'timeout', String(lifetime), 'docker-entrypoint.sh', 'postgres', ...flags('-c', { max_wal_size: '128MB', shared_buffers: '16MB', ...settings }));

// native 이미지에는 명령줄 도구가 없어, 도구만 쓰는 컨테이너를 JVM 이미지로 따로 둔다. 브로커와 메모리를 나누지 않는다.
const createTools = (docker, name, network, { memory }, lifetime) =>
  docker(...box(name, network, memory, 128), '-e', 'KAFKA_HEAP_OPTS=-Xmx64m', '--entrypoint', 'sleep', IMAGES.jvm, String(lifetime));

// 장의 코드와 공통 코드가 같은 패키지를 쓰도록, 공통 폴더의 node_modules는 가린다.
const createApp = (docker, name, network, { appMemory, lifetime, extra }, brokers) =>
  docker(...box(name, network, appMemory, 128), '--network-alias', APP_HOST, '--init', '--read-only', '--tmpfs', '/tmp:size=8m',
    '-v', `${LABS}:/work/labs:ro`, '-v', `${CONTENT}:/work/content:ro`, '-v', `${MODULES}:/work/node_modules:ro`, '--tmpfs', '/work/labs/kafka-common/node_modules',
    ...(extra ? ['-v', `${extra}:/work/extra:ro`] : []),
    ...flags('-e', { BROKERS: brokers.length, PGHOST: 'db', PGUSER: 'postgres', PGDATABASE: 'postgres' }), APP.image, 'sleep', String(lifetime));

const waitFor = async (check, what, detail) => {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await sleep(200);
  }
  throw new Error(`${what}가 준비되지 않음\n${detail()}`);
};
const quietly = (work) => {
  try { return work(); } catch { return undefined; }
};

const collect = (stream) => {
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  return () => Buffer.concat(chunks).toString();
};
// 스스로 143으로 끝난 프로그램과 구분하려고 지난 시간도 본다.
const finish = (child, label, limit, act) => {
  const [lines, err, startedAt] = [[], collect(child.stderr), Date.now()];
  const answer = async (action, index) => {
    const reply = await act(action, index).then(() => 'ok', (error) => error.message.replaceAll('\n', ' '));
    child.stdin.write(`${reply}\n`);
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    const request = line.match(HOST_REQUEST);
    if (request) answer(request[1], Number(request[2]));
    else lines.push(line);
  });
  child.stdin.on('error', () => {});
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, timedOut: TIMED_OUT.includes(code) && Date.now() - startedAt >= limit * 1000, out: lines.join('\n'), err: err(), label }));
  });
};
export const parseReport = ({ code, timedOut, out, err, label }) => {
  if (timedOut) throw new Error(`${label}: 바깥의 시간 제한으로 끝남\n${out}${err}`);
  if (code !== 0) throw new Error(`${label}: ${code}(으)로 끝남\n${out}${err}`);
  return JSON.parse(out.trim().split('\n').at(-1));
};

// 도중에 끊겨도 이 프로그램이 띄운 실습을 모두 치운다.
const running = new Set();
const stopAll = () => { [...running].forEach((stop) => stop()); process.exit(143); };
const watchSignals = () => ['SIGINT', 'SIGTERM', 'SIGHUP']
  .filter((signal) => !process.listeners(signal).includes(stopAll)).forEach((signal) => process.on(signal, stopAll));

// extra: labs 밖의 장면을 돌릴 때 붙일 폴더. run('../extra/파일')로 부른다.
export const startLab = async (options, { docker = runDocker, check = checkPackages } = {}) => {
  const lab = { appMemory: 160, lifetime: 600, ...options };
  const brokers = describeBrokers(lab);
  checkOptions(lab, brokers);
  check();
  // 이름으로 지우면 이름이 겹친 남의 것까지 지우므로, 만들 때 받은 ID만 지운다.
  const mine = [];
  const stop = () => {
    mine.splice(0).reverse().forEach((args) => quietly(() => docker(...args)));
    running.delete(stop);
  };
  const keep = (id, ...remove) => { mine.push([...remove, id]); return id; };
  const keepBox = (id) => keep(id, 'rm', '-f', '-v');
  running.add(stop);
  watchSignals();

  // 다시 켠 브로커의 기록에는 지난번의 줄도 있으므로 이번에 켜진 뒤의 것만 본다.
  const isReady = (id) => READY.test(docker('logs', '--since', docker('inspect', '-f', '{{.State.StartedAt}}', id), id));
  const waitBroker = (id, { host }) => waitFor(() => quietly(() => isReady(id)), host, () => quietly(() => docker('logs', '--tail', '40', id)));
  const waitDb = (id) => waitFor(() => quietly(() => docker('exec', id, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtc', 'SELECT 1')) === '1', 'db', () => docker('logs', id));

  const launch = async () => {
    const network = keep(docker('network', 'create', '--internal', `${lab.name}-net`), 'network', 'rm');
    const controller = lab.controller && keepBox(createController(docker, `${lab.name}-c1`, network, lab.controller, lab.lifetime));
    const ids = brokers.map((broker) => keepBox(createBroker(docker, `${lab.name}-${broker.host}`, network, broker, lab.lifetime)));
    const db = lab.db && keepBox(createDb(docker, `${lab.name}-db`, network, lab.db, lab.lifetime));
    const tools = lab.tools && keepBox(createTools(docker, `${lab.name}-tools`, network, lab.tools, lab.lifetime));
    const app = keepBox(createApp(docker, `${lab.name}-app`, network, lab, brokers));
    const others = [controller, db, tools].filter(Boolean);
    docker('start', ...ids, ...others, app);
    await Promise.all(ids.map((id, i) => waitBroker(id, brokers[i])));
    if (db) await waitDb(db);
    return { network, ids, controller, db, tools, app };
  };
  const { network, ids, controller, db, tools, app } = await launch().catch((error) => { stop(); throw error; });

  const actions = {
    pause: (id) => docker('pause', id),
    resume: (id) => docker('unpause', id),
    kill: (id) => docker('kill', id),
    shutdown: (id) => docker('stop', '-t', '60', id),
    boot: (id) => docker('start', id),
    start: async (id, broker) => { docker('start', id); await waitBroker(id, broker); },
    cut: (id) => docker('network', 'disconnect', network, id),
    join: (id, { host }) => docker('network', 'connect', '--alias', host, network, id),
  };
  const act = async (action, index = 1) => {
    if (!actions[action] || !ids[index - 1]) throw new Error(`할 수 없는 동작: ${action} ${index}`);
    await actions[action](ids[index - 1], brokers[index - 1]);
  };
  // 끝나기를 기다리지 않는다. 도중에 죽이거나 여러 프로그램을 함께 띄울 때 쓴다.
  const start = (file, args = [], limit = 90) => {
    const child = spawn('docker', ['exec', '-i', app, 'timeout', String(limit), 'node', `/work/labs/${file}`, ...args.map(String)], { stdio: ['pipe', 'pipe', 'pipe'] });
    return finish(child, `${file} ${args.join(' ')}`, limit, act);
  };
  const inBroker = (command, index = 1) => docker('exec', ids[index - 1], ...command);
  return {
    network, app, controller, db, tools, start, stop, act, inBroker,
    brokers: ids,
    run: async (file, ...args) => parseReport(await start(file, args)),
    // 예: tool('kafka-consumer-groups', ['--describe', '--group', 'stock']). startLab에 tools: { memory: 170 }이 있어야 한다.
    tool: (name, args = []) => docker('exec', tools, `/opt/kafka/bin/${name}.sh`, '--bootstrap-server', 'b1:9092', ...args),
    inTools: (script) => docker('exec', tools, 'sh', '-c', script),
    sql: (text) => docker('exec', db, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-c', text),
    logs: (index = 1) => docker('logs', ids[index - 1]),
    // 메모리 부족으로 죽은 것이 있으면 그 결과는 버린다.
    oomKilled: () => [...ids, app, controller, db, tools].filter(Boolean).filter((id) => docker('inspect', '-f', '{{.State.OOMKilled}}', id) === 'true'),
    memory: (id = ids[0]) => readMemory(docker('exec', id, 'sh', '-c', 'cd /sys/fs/cgroup; echo current $(cat memory.current); echo peak $(cat memory.peak); cat memory.stat')),
  };
};

const mib = (bytes) => Math.round(Number(bytes) / 1024 ** 2);
// 페이지 캐시(file)는 한도에 닿으면 커널이 비운다. 그래서 뺀 값(used)을 따로 낸다.
export const readMemory = (text) => {
  const stat = Object.fromEntries(text.split('\n').map((line) => line.split(' ')));
  return { current: mib(stat.current), peak: mib(stat.peak), anon: mib(stat.anon), file: mib(stat.file), used: mib(stat.current - stat.file) };
};
