import { spawnSync } from 'node:child_process';

const REPEAT = 40;

const runOnce = (file) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 5_000 });
  if (status !== 0) throw new Error(`${file}: ${stderr}`);
  return stdout.trim();
};

const count = (file) => {
  const counts = new Map();
  for (let i = 0; i < REPEAT; i += 1) {
    const order = runOnce(file);
    counts.set(order, (counts.get(order) ?? 0) + 1);
  }
  return counts;
};

for (const file of ['main.cjs', 'main.mjs', 'main-await.mjs', 'io.cjs']) {
  for (const [order, times] of count(file)) console.log([file, `${times}/${REPEAT}`, order].join('\t'));
}
