// 5,000줄을 쓰자마자 끝낸다. now면 process.exit()로, 아니면 다 내보낼 때까지 두고 끝낸다.
const LINES = 5000;
for (let i = 1; i <= LINES; i += 1) process.stdout.write(`line=${i} ${'x'.repeat(100)}\n`);
if (process.argv[2] === 'now') process.exit(1);
process.exitCode = 1;
