// 버전이 다른 서버를 한 대나 두 대 띄운다.
import { execFileSync } from 'node:child_process';
import { startLab } from '../redis-common/lab.mjs';

const VERSIONS = {
  'Redis 7.2': { product: 'redis', image: 'redis:7.2' },
  'Redis 7.4': { product: 'redis', image: 'redis:7.4' },
  'Redis 8.12': { product: 'redis' },
  'Valkey 8.1': { product: 'valkey', image: 'valkey/valkey:8.1' },
  'Valkey 9.2': { product: 'valkey' },
};
// 읽기 전용 컨테이너에서 레플리카가 받은 파일을 둘 곳. 모아서 보내려고 5초 기다리는 기본값은 시간만 늘리므로 끈다.
const PAIR = { dir: '/tmp', 'repl-diskless-sync-delay': 0 };
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

const withServers = async (servers, use) => {
  const lab = await startLab({ name: 'node-redis-migration', memory: 96, servers });
  try {
    const result = await use(lab);
    if (lab.oomKilled().length) throw new Error('메모리 부족으로 죽은 컨테이너가 있음');
    return result;
  } finally {
    lab.stop();
  }
};
const run = (lab, ...args) => lab.run('redis-migration/scenes.mjs', ...args);

export const alone = (version, ...scene) => withServers([VERSIONS[version]], (lab) => run(lab, ...scene));
// 이어지지 않았으면 까닭을 가리도록 두 서버의 기록을 함께 돌려준다.
export const pair = (from, to, ...scene) => withServers([from, to].map((version) => ({ ...VERSIONS[version], settings: PAIR })), async (lab) => {
  const result = await run(lab, ...scene);
  return result.linked === false ? { ...result, logs: `${lab.logs(1)}\n${lab.logs(2)}` } : result;
});

export const FILES = { rdb: { save: '3600 1' }, aof: { appendonly: 'yes' }, commands: { appendonly: 'yes', 'aof-use-rdb-preamble': 'no' } };
// from이 정상 종료하며 남긴 파일을 to에 준다. 켜지지 않으면 서버의 기록을 돌려준다.
export const passFile = async (from, to, kind, { scene = 'write', extra = {} } = {}) => {
  // 이름을 정하면 이미 있는 볼륨을 돌려받으므로 Docker가 새 이름을 붙이게 한다.
  const data = docker('volume', 'create');
  const server = (version, more = {}) => [{ ...VERSIONS[version], data, settings: { ...FILES[kind], ...more } }];
  try {
    const wrote = await withServers(server(from), async (lab) => {
      const result = await run(lab, ...scene.split(' '));
      lab.act('shutdown');
      return result;
    });
    const got = await withServers(server(to, extra), (lab) => run(lab, 'read')).catch((error) => ({ refused: error.message }));
    return got.refused ? got : { same: JSON.stringify(got) === JSON.stringify(wrote) };
  } finally {
    docker('volume', 'rm', data);
  }
};
