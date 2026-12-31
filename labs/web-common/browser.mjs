// 화면 없는 Chrome으로 페이지를 열어 본다. 빈 프로필을 쓰고 끝나면 지운다.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startChrome } from '../sec-common/chrome.mjs';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const withBrowser = async (work) => {
  const profile = mkdtempSync(join(tmpdir(), 'web-lab-'));
  const browser = await startChrome(CHROME, profile);
  try { return await work(browser); } finally {
    await browser.close();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
};

const HOP = ['content-encoding', 'content-length', 'transfer-encoding', 'connection'];
// 사이트 앞에 서서 JS 파일만 늦게 보낸다
export const slowScripts = async (target, delay) => {
  const relay = async (request, response) => {
    const body = Buffer.concat(await request.toArray());
    if (request.url.includes('.js')) await sleep(delay);
    const { host, connection, ...headers } = request.headers;
    const answer = await fetch(target + request.url, { method: request.method, headers: { ...headers, 'x-forwarded-host': host }, body: body.length ? body : undefined, redirect: 'manual' });
    const kept = Object.fromEntries([...answer.headers].filter(([name]) => !HOP.includes(name)));
    response.writeHead(answer.status, kept);
    for await (const part of answer.body ?? []) response.write(part);
    response.end();
  };
  const server = createServer((request, response) => {
    // 브라우저가 먼저 끊은 요청은 버린다
    relay(request, response).catch(() => response.destroy());
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
};
