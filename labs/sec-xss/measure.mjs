// 진짜 Chrome에서 글을 네 자리에 세 가지 방법으로 넣고, 끼워 둔 코드가 실행되는지 본다.
// 사용: node measure.mjs <Chrome 실행 파일> <빈 프로필 폴더>
import { listen, startChrome } from '../sec-common/chrome.mjs';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const [chrome, profile] = process.argv.slice(2);
const book = openChapter('security/11-xss');
const { forText, forLink, forScript } = await evaluate(book.codeOf('놓이는 자리에 맞게 바꾸기'), {}, ['forText', 'forLink', 'forScript']);
const raw = (text) => text;
const mark = '<script>function ran(){window.hit=1}</script>';
const places = {
  text: { bad: '<img src=x onerror="ran()">', page: (v) => `<p id="out">${v}</p>`, right: forText, read: 'out.textContent' },
  attribute: { bad: '" onclick="ran()', page: (v) => `<input id="out" value="${v}">`, right: forText, read: 'out.value', after: 'out.click()' },
  link: { bad: 'javascript:ran()', page: (v) => `<a id="out" href="${v}">가게</a>`, right: (v) => forText(forLink(v)), read: 'out.getAttribute("href")', after: 'out.click()' },
  script: { bad: '</script><img src=x onerror="ran()">', page: (v, quoted) => `<script>window.data = ${quoted ? v : `"${v}"`}</script>`, right: forScript, read: 'window.data' },
};
let html = '';
let policy = '';
const site = await listen((req, res) => {
  if (req.url === '/else.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.hit = 1');
  const headers = { 'content-type': 'text/html; charset=utf-8' };
  if (policy) headers['content-security-policy'] = policy;
  res.writeHead(200, headers).end(`<!doctype html><meta charset="utf-8">${html}`);
});
const { open, run, close, version } = await startChrome(chrome, profile);
const show = async (body, csp = '') => {
  [html, policy] = [body, csp];
  await open(`http://shop.localhost:${site.port}/`, 500);
};
const outcome = async ({ bad, page, read, after }, change, quoted) => {
  await show(mark + page(change(bad), quoted));
  if (after) await run(after, 200);
  if (await run('window.hit === 1')) return '실행됨';
  return (await run(read)) === bad ? '글자로 보임' : '실행 안 됨, 글이 바뀜';
};
const slots = {};
for (const [name, place] of Object.entries(places)) {
  slots[name] = [await outcome(place, raw), await outcome(place, forText), await outcome(place, place.right, name === 'script')];
}

const policies = { none: '', self: "script-src 'self' 'unsafe-inline'", nonce: "script-src 'nonce-n1' 'strict-dynamic'; object-src 'none'; base-uri 'none'" };
const scripts = {
  handler: '<img src=x onerror="window.hit=1">',
  foreign: `<script src="http://else.localhost:${site.port}/else.js"></script>`,
  ours: '<script nonce="n1">window.hit = 1</script>',
};
const csp = {};
for (const [name, body] of Object.entries(scripts)) {
  csp[name] = [];
  for (const one of Object.values(policies)) {
    await show(body, one);
    csp[name].push((await run('window.hit === 1')) ? '실행됨' : '막힘');
  }
}
await show('<p id="out"></p>');
const setHTML = await run('typeof Element.prototype.setHTML');
console.log(JSON.stringify({ browser: version.replace(/\..*/, ''), slots, csp, setHTML }, null, 1));
await close();
site.close();
process.exit(0);
