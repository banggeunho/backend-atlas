// 두 제품에서 장면을 모두 실행해 결과를 모은다. LAB_SAVED에 적힌 파일이 있으면 컨테이너 없이 그 결과를 쓴다.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { OLD, range } from './data.mjs';

const COUNT = 800_000;
const book = openChapter('redis/07-big-keys');
const linesOf = (title) => book.codeOf(title).split('\n').filter((line) => line && !line.startsWith('#'));
const SETTINGS = ['lazyfree-lazy-user-del', 'lazyfree-lazy-expire', 'lazyfree-lazy-eviction', 'slowlog-log-slower-than'];
const names = range(50).map(String);

const costs = async (scene, lab) => {
  const result = {};
  await scene('load', 50);
  result.small = { all: await scene('cost', 'HGETALL', OLD), dump: await scene('cost', 'DUMP', OLD), get: await scene('cost', 'HGET', OLD, '42') };
  lab.cli(['FLUSHALL', 'SYNC']);
  result.load = await scene('load', COUNT);
  result.length = await scene('cost', 'HLEN', OLD);
  result.get = await scene('cost', 'HGET', OLD, '42');
  result.some = await scene('cost', 'HMGET', OLD, ...names);
  result.dump = await scene('cost', 'DUMP', OLD);
  result.all = await scene('cost', 'HGETALL', OLD);
  result.behindAll = await scene('behind', 'HGETALL', OLD);
  return result;
};
const removals = async (scene, lab, product) => {
  const result = { unlinked: await scene('rightAfter', 'UNLINK') };
  await scene('load', COUNT);
  result.unlink = await scene('cost', 'UNLINK', OLD);
  await scene('load', COUNT);
  result.del = product === 'redis' ? await scene('behind', 'DEL', OLD) : await scene('cost', 'DEL', OLD);
  await scene('load', 1_000);
  const [command, info] = linesOf('큰 키를 지우고 확인하기');
  result.command = { removed: lab.cli(command.split(' ')), info: lab.cli(info.split(' ')) };
  result.lazy = await scene('lazy');
  result.settings = Object.fromEntries(SETTINGS.map((name) => [name, lab.cli(['CONFIG', 'GET', name]).split('\n')[1]]));
  return result;
};
const splitting = async (split, lab) => {
  const result = { page: await split('page'), order: await split('order'), deploy: await split('deploy'), race: await split('race'), trim: await split('trim', 500_000), mixture: await split('mixture') };
  const commands = linesOf('큰 키를 훑어 찾기').map((line) => line.split(' ').slice(1));
  result.found = commands.map((args) => lab.cli(args));
  lab.cli(['FLUSHALL', 'SYNC']);
  result.whole = await split('whole', COUNT, 5);
  return result;
};

const measureOne = async (product) => {
  const lab = await startLab({ name: 'node-redis-big-keys', product, memory: 300, settings: { maxmemory: '270mb' }, lifetime: 900 });
  const scene = (...args) => lab.run('redis-big-keys/scenes.mjs', ...args);
  const split = async (...args) => {
    lab.cli(['FLUSHALL', 'SYNC']);
    return lab.run('redis-big-keys/split.mjs', ...args);
  };
  try {
    const result = await costs(scene, lab);
    if (product === 'valkey') result.large = lab.cli(['COMMANDLOG', 'GET', '10', 'large-reply']);
    Object.assign(result, await removals(scene, lab, product), { split: await splitting(split, lab) });
    return { ...result, killed: lab.oomKilled(), peak: lab.memoryPeakMiB() };
  } finally {
    lab.stop();
  }
};

export const measure = async () => {
  const saved = process.env.LAB_SAVED;
  if (saved && existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8'));
  const result = { valkey: await measureOne('valkey'), redis: await measureOne('redis') };
  if (saved) writeFileSync(saved, JSON.stringify(result));
  return result;
};
