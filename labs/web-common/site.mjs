// Next.js 사이트를 만들어 띄우고 끈다. 호스트의 127.0.0.1에서만 돈다. 처음 한 번 labs/web-common/app에서 npm ci를 돌린다.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const HOME = fileURLToPath(new URL('./app/', import.meta.url));
const NEXT = join(HOME, 'node_modules/next/dist/bin/next');
const ENV = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' };
const LAYOUT = 'export default function Layout({ children }) {\n  return <html lang="ko"><body>{children}</body></html>;\n}\n';
const CONFIG = (options) => `export default ${JSON.stringify({ cacheComponents: true, partialPrefetching: true, ...options })};\n`;

const freePort = async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  return port;
};

// files는 { 'app/page.js': 글 } 꼴이다. 만드는 데 실패하면 오류의 글을 던진다.
export const makeSite = (name, files, { options = {}, env = {} } = {}) => {
  if (!existsSync(NEXT)) throw new Error('Next.js가 없음: labs/web-common/app에서 npm ci를 먼저 실행');
  const root = join(HOME, '.sites', name);
  rmSync(root, { recursive: true, force: true });
  const all = { 'package.json': '{ "type": "module" }\n', 'next.config.js': CONFIG(options), 'app/layout.js': LAYOUT, ...files };
  Object.entries(all).forEach(([path, text]) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  });
  // 만드는 동안에도 같은 프로세스의 가짜 API가 답해야 하므로 기다리지 않는 쪽을 쓴다
  const build = async () => {
    const done = await promisify(execFile)('node', [NEXT, 'build'], { cwd: root, env: { ...ENV, ...env }, timeout: 180_000 })
      .catch((error) => { throw new Error(error.stdout + error.stderr); });
    return done.stdout;
  };
  const start = async (more = {}) => {
    const port = await freePort();
    const child = spawn('node', [NEXT, 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env: { ...ENV, ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    [child.stdout, child.stderr].forEach((stream) => stream.on('data', (part) => { log += part; }));
    const url = `http://127.0.0.1:${port}`;
    for (let tries = 0; tries < 100 && !log.includes('Ready'); tries += 1) await sleep(100);
    const stop = async () => { child.kill('SIGTERM'); if (child.exitCode === null) await once(child, 'exit'); };
    return { url, stop, log: () => log };
  };
  return { root, build, start, clean: () => rmSync(root, { recursive: true, force: true }) };
};
