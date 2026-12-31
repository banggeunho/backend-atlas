import { pbkdf2 } from 'node:crypto';
import { setImmediate as yieldToLoop, setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';

const hash = promisify(pbkdf2);
const HASH_ROUNDS = Number(process.env.HASH_ROUNDS ?? 300_000);
const calculate = (ms) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};
const repeat = async (work) => { for (;;) await work(); };
const together = (count, work) => { for (let i = 0; i < count; i += 1) repeat(work); };
const oneHash = () => hash('password', 'salt', HASH_ROUNDS, 64, 'sha512');
export const makeItems = (count) => Array.from({ length: count }, (_, i) => ({ id: i, price: i * 10, name: `item-${i}` }));

const kept = [];
// 살아 있는 객체로 힙을 채워 한도에 가깝게 두고, 금방 버릴 객체를 계속 만든다.
const nearLimit = ({ keepItems, churn }) => {
  for (let i = 0; i < keepItems / 1_000; i += 1) kept.push(makeItems(1_000));
  const recent = [];
  repeat(async () => {
    recent.push(makeItems(churn));
    if (recent.length > 8) recent.shift();
    await yieldToLoop();
  });
};

export const createCauses = ({ pool, ship, query }) => ({
  none: () => {},
  compute: () => repeat(async () => { calculate(300); await pause(300); }),
  hash: () => together(16, oneHash),
  // 빌린 연결을 쥔 채 외부 호출을 기다린다.
  hold: () => together(12, () => pool.use(async (connection) => { await query(connection); await ship('/ship?slow'); await pause(280); })),
  busyCompute: () => repeat(async () => { calculate(50); await yieldToLoop(); }),
  busyHash: () => together(1, oneHash),
  busyGc: () => nearLimit({ keepItems: Number(process.env.KEEP ?? 2_400_000), churn: 20_000 }),
  busyHashes: () => together(4, oneHash),
});
