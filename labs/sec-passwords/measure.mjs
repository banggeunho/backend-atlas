// 컨테이너 안에서 돈다. 해시 하나의 시간과, 로그인이 몰렸을 때의 메모리를 잰다.
import { argon2, createHash, pbkdf2, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const [mode, size] = process.argv.slice(2);
const slow = promisify(argon2);
const salt = randomBytes(16);
const cost = { nonce: salt, memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const hash = (message) => slow('argon2id', { ...cost, message });
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

const each = async (work, times) => {
  const spent = [];
  for (let at = 0; at < times; at += 1) {
    const from = performance.now();
    await work(`비밀번호${at}`);
    spent.push(performance.now() - from);
  }
  return median(spent);
};
const fast = () => {
  const from = performance.now();
  for (let at = 0; at < 200_000; at += 1) createHash('sha256').update(salt).update(`비밀번호${at}`).digest();
  return (performance.now() - from) / 200_000;
};
const peak = () => Number(readFileSync('/sys/fs/cgroup/memory.peak', 'utf8')) / 2 ** 20;

const modes = {
  cost: async () => ({
    sha256: fast(),
    pbkdf2: await each((text) => promisify(pbkdf2)(text, salt, 600_000, 32, 'sha256'), 15),
    argon2id: await each(hash, 40),
  }),
  burst: async () => {
    const before = peak();
    const from = performance.now();
    await Promise.all(Array.from({ length: Number(size) }, (_, at) => hash(`비밀번호${at}`)));
    return { ms: performance.now() - from, before, peak: peak() };
  },
};
console.log(JSON.stringify({ mode, threads: process.env.UV_THREADPOOL_SIZE ?? '4', ...(await modes[mode]()) }));
