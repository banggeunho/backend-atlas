import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import { readCalls } from './syscalls.mjs';

const LOG = '/tmp/trace.log';
const REPEAT = 5;
const WATCHED = 'accept4,openat,read,write,writev,fsync,close,shutdown';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const order = async () => {
  const request = http.get('http://127.0.0.1:3000/order', { agent: false, timeout: 10_000 });
  request.on('timeout', () => request.destroy(new Error('응답이 10초 안에 오지 않음')));
  const [response] = await once(request, 'response');
  response.resume();
  await once(response, 'end');
  if (response.statusCode !== 200) throw new Error(`${response.statusCode}로 답함`);
};

const traceOrder = async (mainThread) => {
  const { size } = await stat(LOG);
  await order();
  await pause(300);
  return readCalls((await readFile(LOG)).subarray(size).toString(), mainThread);
};

const waitStarted = (server) =>
  Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => {
      throw new Error(`서버가 시작하지 못함(종료 코드 ${code})`);
    }),
  ]);

const server = spawn('strace', ['-f', '-yy', '-e', `trace=${WATCHED}`, '-o', LOG, 'node', 'server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
try {
  await waitStarted(server);
  // 첫 요청에는 코드를 읽고 결제 API와 연결하는 일이 섞이므로 결과에서 뺀다.
  await order();
  await pause(300);
  const [mainThread] = (await readFile(LOG, 'utf8')).split(' ', 1);
  const runs = [];
  for (let i = 0; i < REPEAT; i += 1) runs.push(await traceOrder(mainThread));
  const lines = runs.map((calls) => calls.map(({ thread, name, target }) => [thread, name, target].join('\t')).join('\n'));
  console.log(`스레드\t시스템 콜\t대상\n${lines[0]}`);
  console.log(`\n주문 ${REPEAT}번, 순서가 같은 것 ${lines.filter((line) => line === lines[0]).length}번`);
} finally {
  server.kill('SIGKILL');
}
process.exit(0);
