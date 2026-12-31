import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { BOTH_ORDERS, makeApp, runAudit, runBoth, runLimited } from './permission.mjs';

// runNode가 동기라서 답하는 서버는 다른 프로세스에 둔다.
export const startServer = async () => {
  const code = `require('node:http').createServer((q, r) => r.end()).listen(0, '0.0.0.0', function () { console.log(this.address().port); })`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [port] = await once(child.stdout, 'data');
  return { port: String(port).trim(), stop: () => child.kill() };
};

if (import.meta.main) {
  const folder = makeApp();
  const { port, stop } = await startServer();
  const major = Number(process.versions.node.split('.')[0]);
  const near = { PORT: port, HOST: '127.0.0.1' };
  const other = { PORT: port, HOST: '127.0.0.9' };
  const print = (label, { error, output }) => console.log([label, error ?? `됨 ${output}`].join('\t'));
  const plain = ['read-inside', 'read-outside', 'read-link', 'write', 'spawn', 'worker', 'env', 'listen'];
  plain.forEach((name) => print(name, runLimited(folder, `${name}.mjs`)));
  print('connect', runLimited(folder, 'connect.mjs', [], near));
  print('fetch', runLimited(folder, 'fetch.mjs', [], near));
  print('spawn + allow-child-process', runLimited(folder, 'spawn.mjs', ['--allow-child-process']));
  print('spawn-node + allow-child-process', runLimited(folder, 'spawn-node.mjs', ['--allow-child-process']));
  print('worker execArgv=[] + allow-worker', runLimited(folder, 'worker-escape.mjs', ['--allow-worker']));
  if (major >= 26) {
    print('listen + allow-net', runLimited(folder, 'listen.mjs', ['--allow-net']));
    print('connect + allow-net', runLimited(folder, 'connect.mjs', ['--allow-net'], near));
    print('다른 주소 + allow-net', runLimited(folder, 'connect.mjs', ['--allow-net'], other));
    print('다른 주소 + allow-net=127.0.0.1', runLimited(folder, 'connect.mjs', ['--allow-net=127.0.0.1'], other));
  }
  print('spawn-wider + allow-child-process', runLimited(folder, 'spawn-wider.mjs', ['--allow-child-process']));
  print('audit', runAudit(folder));
  BOTH_ORDERS.forEach((order) =>
    ['read-outside', 'write', 'spawn', 'worker'].forEach((name) =>
      print(`${order.join(' ')} ${name}`, runBoth(folder, order, `${name}.mjs`))));
  stop();
}
