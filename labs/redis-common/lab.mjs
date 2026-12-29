// 캐시 서버 1~6대와 Node.js 컨테이너를 띄우고 치운다. 호스트에서 쓴다.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LABS = fileURLToPath(new URL('../', import.meta.url));
const CONTENT = fileURLToPath(new URL('../../content/', import.meta.url));
const MODULES = fileURLToPath(new URL('./node_modules/', import.meta.url));
const IMAGES = { valkey: 'valkey/valkey:9.2.2', redis: 'redis:8.12.2' };
const APP_IMAGE = 'node:26.15.1-slim';
const MEMORY_LIMIT = 512;
const MAX_SERVERS = 6;
const TIMED_OUT = [124, 143];
const HOST_REQUEST = /^@@host (\w+) (\d+)$/;
const ACTIONS = { pause: ['pause'], resume: ['unpause'], kill: ['kill'], shutdown: ['stop', '-t', '30'], start: ['start'] };

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const flags = (option, values) => Object.entries(values).flatMap(([key, value]) => [option, `${key}=${value}`]);
const box = (name, network, memory, pids) => ['create', '--name', name, '--network', network, '--memory', `${memory}m`, '--memory-swap', `${memory}m`, '--pids-limit', String(pids), '--read-only', '--tmpfs', '/tmp:size=8m'];

// 저장은 끄고 maxmemory는 컨테이너 한도의 절반으로 둔다. 둘 다 제품의 기본값이 아니다.
const defaultSettings = (memory) => ({ save: '', 'protected-mode': 'no', maxmemory: `${Math.floor(memory / 2)}mb` });
// 값이 undefined인 설정은 넘기지 않으므로 제품의 기본값으로 돌아간다.
const settingArgs = (settings) => Object.entries(settings).filter(([, value]) => value !== undefined).flatMap(([key, value]) => [`--${key}`, String(value)]);

const describeServer = (shared, own, index) => {
  const server = { product: 'valkey', memory: 256, ...shared, ...own };
  return {
    ...server,
    host: `s${index + 1}`,
    image: server.image ?? IMAGES[server.product],
    settings: { ...defaultSettings(server.memory), ...shared.settings, ...own.settings },
  };
};
const describeServers = ({ servers, product, memory, image, settings }) => {
  const shared = Object.fromEntries(Object.entries({ product, memory, image, settings }).filter(([, value]) => value !== undefined));
  const list = Array.isArray(servers) ? servers : Array.from({ length: servers }, () => ({}));
  return list.map((own, index) => describeServer(shared, own, index));
};

const checkOptions = ({ name, appMemory }, servers) => {
  if (!/^node-redis-[a-z0-9-]+$/.test(name)) throw new Error(`컨테이너 이름은 node-redis-로 시작해야 함: ${name}`);
  if (servers.length < 1 || servers.length > MAX_SERVERS) throw new Error(`캐시 서버는 1~${MAX_SERVERS}대여야 함: ${servers.length}`);
  const unknown = servers.find(({ product }) => !IMAGES[product]);
  if (unknown) throw new Error(`모르는 제품: ${unknown.product}`);
  const total = servers.reduce((sum, { memory }) => sum + memory, appMemory);
  if (total > MEMORY_LIMIT) throw new Error(`컨테이너의 메모리 합이 ${MEMORY_LIMIT}MiB를 넘음: ${total}MiB`);
  if (!existsSync(MODULES)) throw new Error('패키지가 없음: labs/redis-common에서 npm ci --ignore-scripts를 먼저 실행');
};

// --foreground가 없으면 정상 종료 신호가 캐시 서버에 두 번 간다.
const createServer = (name, network, { host, image, product, memory, settings, data }, lifetime) =>
  docker(...box(name, network, memory, 64), '--network-alias', host, ...(data ? ['-v', `${data}:/data`] : []), image,
    'timeout', '--foreground', String(lifetime), 'docker-entrypoint.sh', `${product}-server`, ...settingArgs(settings));

// 장의 코드와 공통 코드가 같은 패키지를 쓰도록, 공통 폴더의 node_modules는 가린다.
const createApp = (name, network, { appMemory, lifetime }, servers) =>
  docker(...box(name, network, appMemory, 64), '--init',
    '-v', `${LABS}:/work/labs:ro`, '-v', `${CONTENT}:/work/content:ro`, '-v', `${MODULES}:/work/node_modules:ro`, '--tmpfs', '/work/labs/redis-common/node_modules',
    ...flags('-e', { PRODUCT: servers[0].product, SERVERS: servers.length }), APP_IMAGE, 'sleep', String(lifetime));

const answers = (id, product) => {
  try {
    return docker('exec', id, `${product}-cli`, 'PING') === 'PONG';
  } catch {
    return false;
  }
};
const waitReady = async (id, { host, product }) => {
  for (let i = 0; i < 150; i += 1) {
    if (answers(id, product)) return;
    await sleep(100);
  }
  throw new Error(`${host}가 준비되지 않음\n${docker('logs', id)}`);
};

const collect = (stream) => {
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  return () => Buffer.concat(chunks).toString();
};
// 스스로 143으로 끝난 프로그램과 구분하려고 지난 시간도 본다.
const finish = (child, label, limit, act) => {
  const [lines, err, startedAt] = [[], collect(child.stderr), Date.now()];
  const answer = (action, index) => {
    try {
      act(action, Number(index));
      child.stdin.write('ok\n');
    } catch (error) {
      child.stdin.write(`${error.message.replaceAll('\n', ' ')}\n`);
    }
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    const request = line.match(HOST_REQUEST);
    if (request) answer(request[1], request[2]);
    else lines.push(line);
  });
  child.stdin.on('error', () => {});
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, timedOut: TIMED_OUT.includes(code) && Date.now() - startedAt >= limit * 1000, out: lines.join('\n'), err: err(), label }));
  });
};
const parseReport = ({ code, timedOut, out, err, label }) => {
  if (timedOut) throw new Error(`${label}: 바깥의 시간 제한으로 끝남\n${out}${err}`);
  if (code !== 0) throw new Error(`${label}: ${code}(으)로 끝남\n${out}${err}`);
  return JSON.parse(out.trim().split('\n').at(-1));
};

// 도중에 끊겨도 이 프로그램이 띄운 실습을 모두 치운다.
const running = new Set();
const stopAll = () => { [...running].forEach((stop) => stop()); process.exit(143); };
const watchSignals = () => ['SIGINT', 'SIGTERM', 'SIGHUP']
  .filter((signal) => !process.listeners(signal).includes(stopAll)).forEach((signal) => process.on(signal, stopAll));

const removeQuietly = (args) => {
  try { docker(...args); } catch { /* 이미 없음 */ }
};

export const startLab = async (options) => {
  const lab = { servers: 1, appMemory: 192, lifetime: 300, ...options };
  const servers = describeServers(lab);
  checkOptions(lab, servers);
  // 이름으로 지우면 이름이 겹친 남의 것까지 지우므로, 만들 때 받은 ID만 지운다.
  const mine = [];
  const stop = () => {
    mine.splice(0).reverse().forEach(removeQuietly);
    running.delete(stop);
  };
  const keep = (id, ...remove) => { mine.push([...remove, id]); return id; };
  running.add(stop);
  watchSignals();

  const launch = async () => {
    const network = keep(docker('network', 'create', '--internal', `${lab.name}-net`), 'network', 'rm');
    const ids = servers.map((server, i) => keep(createServer(`${lab.name}-s${i + 1}`, network, server, lab.lifetime), 'rm', '-f', '-v'));
    const app = keep(createApp(`${lab.name}-app`, network, lab, servers), 'rm', '-f', '-v');
    docker('start', ...ids, app);
    await Promise.all(ids.map((id, i) => waitReady(id, servers[i])));
    return { network, ids, app };
  };
  const { network, ids, app } = await launch().catch((error) => { stop(); throw error; });

  const act = (action, index = 1) => {
    if (!ACTIONS[action] || !ids[index - 1]) throw new Error(`할 수 없는 동작: ${action} ${index}`);
    docker(...ACTIONS[action], ids[index - 1]);
  };
  // 끝나기를 기다리지 않는다. 도중에 죽이거나 여러 프로세스를 함께 띄울 때 쓴다.
  const start = (file, args = [], limit = 60) => {
    const child = spawn('docker', ['exec', '-i', app, 'timeout', String(limit), 'node', `/work/labs/${file}`, ...args.map(String)], { stdio: ['pipe', 'pipe', 'pipe'] });
    return finish(child, `${file} ${args.join(' ')}`, limit, act);
  };
  return {
    network, app, start, stop, act,
    servers: ids,
    run: async (file, ...args) => parseReport(await start(file, args)),
    cli: (args, index = 1) => docker('exec', ids[index - 1], `${servers[index - 1].product}-cli`, ...args),
    logs: (index = 1) => docker('logs', ids[index - 1]),
    // 메모리 부족으로 죽은 것이 있으면 그 결과는 버린다.
    oomKilled: () => [...ids, app].filter((id) => docker('inspect', '-f', '{{.State.OOMKilled}}', id) === 'true'),
    memoryPeakMiB: (index = 1) => Math.ceil(Number(docker('exec', ids[index - 1], 'cat', '/sys/fs/cgroup/memory.peak')) / 1024 ** 2),
  };
};
