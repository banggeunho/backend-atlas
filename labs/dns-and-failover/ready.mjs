import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { NEW, OLD } from './zone.mjs';

export const AUTH = '10.231.53.53';

export const getDirect = (url, options = {}) =>
  new Promise((resolve, reject) => {
    const req = http.get(url, { agent: false, ...options }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
  });

export const waitFor = async (label, check) => {
  for (let tries = 0; tries < 50; tries += 1) {
    if (await check().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`준비되지 않음: ${label}`);
};

export const waitForServers = async () => {
  const auth = new Resolver();
  auth.setServers([AUTH]);
  await waitFor('옛 서버', async () => (await getDirect(`http://${OLD}:8080/`)) === 'old');
  await waitFor('새 서버', async () => (await getDirect(`http://${NEW}:8080/`)) === 'new');
  // 권한 서버에 직접 물어 재귀 리졸버의 캐시를 건드리지 않는다.
  await waitFor('권한 서버', async () => (await auth.resolve4('api.shop.example'))[0] === OLD);
};
