// 진짜 Chrome에 사이트 셋을 열어, 요청마다 어떤 쿠키가 실려 오는지 서버에서 적는다.
// 사용: node measure.mjs <Chrome 실행 파일> <빈 프로필 폴더> [기다릴 초]
import { setTimeout as sleep } from 'node:timers/promises';
import { listen, startChrome } from '../sec-common/chrome.mjs';

const [chrome, profile, wait = '0'] = process.argv.slice(2);
const SHOP = 'shop.localhost';
const hits = [];

const cookies = ['none=1; SameSite=None; Secure', 'lax=1; SameSite=Lax', 'strict=1; SameSite=Strict', 'unset=1'];
const names = (header = '') => header.split('; ').filter(Boolean).map((one) => one.split('=')[0]).sort();
const page = (body) => `<!doctype html><meta charset="utf-8"><body>${body}`;
const site = await listen((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/hit') {
    hits.push({ kind: url.searchParams.get('kind'), method: req.method, cookies: names(req.headers.cookie), site: req.headers['sec-fetch-site'] ?? '없음' });
  }
  const headers = { 'content-type': 'text/html; charset=utf-8' };
  if (url.pathname === '/login') headers['set-cookie'] = cookies.map((one) => `${one}; Path=/; HttpOnly`);
  res.writeHead(200, headers).end(page('ok'));
});
const at = (host, path) => `http://${host}:${site.port}${path}`;
const { open, run, close, version } = await startChrome(chrome, profile);

const hit = (kind) => at(SHOP, `/hit?kind=${encodeURIComponent(kind)}`);
const link = (kind) => `const a=document.createElement('a');a.href='${hit(kind)}';document.body.append(a);a.click()`;
const form = (kind) => `const f=document.createElement('form');f.method='post';f.action='${hit(kind)}';document.body.append(f);f.submit()`;
const image = (kind) => `new Image().src='${hit(kind)}'`;
const send = (kind, type) => `fetch('${hit(kind)}',{method:'POST',credentials:'include',headers:{'content-type':'${type}'},body:'{}'}).catch(()=>0)`;

const scene = async (host, kind, make) => { await open(at(host, '/')); await run(make(kind), 900); };
await open(at(SHOP, '/login'));
await sleep(Number(wait) * 1000);
await scene('evil.localhost', '다른 사이트의 링크를 누름', link);
await scene('evil.localhost', '다른 사이트의 폼이 POST', form);
await scene('evil.localhost', '다른 사이트의 그림 주소', image);
await scene('evil.localhost', 'fetch, text/plain', (kind) => send(kind, 'text/plain'));
await scene('evil.localhost', 'fetch, application/json', (kind) => send(kind, 'application/json'));
await scene(`blog.${SHOP}`, '같은 사이트의 다른 주소가 POST', form);
await scene(SHOP, '우리 화면이 POST', form);
console.log(JSON.stringify({ browser: version, waited: Number(wait), hits }, null, 1));
await close();
site.close();
process.exit(0);
