// 장면마다 쓰는 서버 구성. 공통 코드가 끄는 저장(save '')을 제품의 기본값으로 되돌린다.
import { execFileSync } from 'node:child_process';
import { startLab } from '../redis-common/lab.mjs';

const NAME = 'node-redis-persistence';
const DEFAULT = { save: undefined };
const APPEND = { appendonly: 'yes' };
const SMALL = { dir: '/tmp' };
const small = (product, settings) => ({ name: NAME, product, memory: 64, appMemory: 128, servers: settings.map((own) => ({ settings: own })) });
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

export const one = (product, settings) => small(product, [settings]);
// 기본, 끔, AOF만, 둘 다.
export const four = (product) => small(product, [DEFAULT, {}, APPEND, { ...DEFAULT, ...APPEND }]);
// 옛 파일, 저장할 자리가 8MB인 RDB와 AOF, 기본, AOF.
export const five = (product) => small(product, [{}, { ...DEFAULT, ...SMALL, maxmemory: '40mb' }, { ...APPEND, ...SMALL, maxmemory: '40mb' }, DEFAULT, APPEND]);
export const big = (product) => ({ name: NAME, product, memory: 320, appMemory: 128, lifetime: 600 });

// 공통 코드의 서버는 읽기 전용이라 /data에 따로 볼륨을 붙여야 파일이 남는다. 경우마다 새로 만들고 지운다.
const withVolumes = async (count, use) => {
  const volumes = [];
  try {
    // 이름을 정하면 이미 있는 볼륨을 돌려받으므로 Docker가 새 이름을 붙이게 한다.
    for (let i = 1; i <= count; i += 1) volumes.push(docker('volume', 'create'));
    return await use(volumes);
  } finally {
    volumes.forEach((volume) => docker('volume', 'rm', volume));
  }
};
const withServers = async (options, use) => {
  const lab = await startLab(options);
  try {
    const result = await use(lab);
    if (lab.oomKilled().length) throw new Error('메모리 부족으로 죽은 컨테이너가 있음');
    return result;
  } finally {
    lab.stop();
  }
};
export const withLab = ({ servers = [{}], ...options }, use) => withVolumes(servers.length, (volumes) =>
  withServers({ ...options, servers: servers.map((server, i) => ({ ...server, data: volumes[i] })) }, use));
export const run = (lab, ...args) => lab.run('redis-persistence/scenes.mjs', ...args);
export const fileSize = (lab, index = 1) => Number(docker('exec', lab.servers[index - 1], 'stat', '-c', '%s', '/data/dump.rdb'));
export const removeFile = (lab, index = 1) => docker('exec', lab.servers[index - 1], 'rm', '/data/dump.rdb');
// 정상 종료를 부탁하고 정한 초만 기다린 뒤 강제로 끝낸다.
export const stopWithin = (lab, seconds, index = 1) => docker('stop', '-t', String(seconds), lab.servers[index - 1]);
export const startAgain = (lab, index = 1) => docker('start', lab.servers[index - 1]);

// 같은 데이터 폴더를 두 서버가 차례로 쓴다.
export const handOver = (product, before, first, second) => withVolumes(1, async ([data]) => {
  const reuse = (settings) => ({ ...small(product, []), servers: [{ data, settings }] });
  await withServers(reuse(first), async (lab) => { await run(lab, before); lab.act('shutdown'); });
  return withServers(reuse(second), (lab) => run(lab, 'read'));
});
