// DB 대신 쓰는 프로그램. 켜지고 DB_READY_MS가 지난 뒤에야 접속을 받는다.
import { execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';

export const PORT = 5432;

export const readMs = (value, fallback) => {
  const ms = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(ms) || ms < 0) throw new Error(`0 이상의 정수(밀리초)여야 함: ${value}`);
  return ms;
};

// systemd에 준비를 알린다. NOTIFY_SOCKET은 Type=notify일 때 systemd가 넣어 준다.
export const notifyReady = (env = process.env, run = execFile) => {
  if (!env.NOTIFY_SOCKET) return false;
  run('systemd-notify', ['--ready'], (error) => {
    if (error) console.error(`준비를 알리지 못함: ${error.message}`);
  });
  return true;
};

export const listen = (port, onReady) => {
  const server = createServer((socket) => socket.on('error', () => socket.destroy()));
  return server.listen(port, '127.0.0.1', () => onReady(server));
};

const main = () => {
  const waitMs = readMs(process.env.DB_READY_MS, 20_000);
  console.log('DB 켜짐');
  setTimeout(() => listen(PORT, () => {
    console.log('DB 준비됨');
    notifyReady();
  }), waitMs);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
