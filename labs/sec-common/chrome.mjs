// 화면 없는 Chrome을 빈 프로필로 띄우고 개발자 도구의 통로로 다룬다
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

export const listen = async (handler) => {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { port: server.address().port, close: () => { server.close(); server.closeAllConnections(); } };
};

const findPage = async (ask) => {
  for (let tries = 0; tries < 50; tries += 1) {
    const list = await ask('/json').catch(() => []);
    const found = list.find((one) => one.type === 'page');
    if (found) return found.webSocketDebuggerUrl;
    await sleep(200);
  }
  throw new Error('Chrome이 뜨지 않음');
};

export const startChrome = async (program, profile) => {
  const browser = spawn(program, ['--headless', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  const base = () => `http://127.0.0.1:${readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0]}`;
  const ask = async (path) => (await fetch(base() + path)).json();
  const socket = new WebSocket(await findPage(ask));
  await once(socket, 'open');
  let last = 0;
  const call = (method, params = {}) => new Promise((ok) => {
    const mine = (last += 1);
    const hear = ({ data }) => {
      const got = JSON.parse(data);
      if (got.id !== mine) return;
      socket.removeEventListener('message', hear);
      ok(got.result);
    };
    socket.addEventListener('message', hear);
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
  const open = async (url, wait = 700) => { await call('Page.navigate', { url }); await sleep(wait); };
  const run = async (expression, wait = 0) => {
    const { result } = await call('Runtime.evaluate', { expression, userGesture: true, returnByValue: true });
    await sleep(wait);
    return result.value;
  };
  const close = async () => { await call('Browser.close'); browser.kill(); };
  return { call, open, run, close, version: (await ask('/json/version')).Browser };
};
