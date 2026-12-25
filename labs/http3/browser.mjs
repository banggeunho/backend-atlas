// 실제 Chromium이 HTTP/3를 찾아가는 과정과, UDP 443이 막혔을 때의 동작을 본다.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const { ROUTER, SERVER, FAR } = process.env;
const PORT = 9222;
const PAGE = 'https://shop.test/';

const text = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
  return res.text();
};
const control = (path) => text(`http://${ROUTER}:8080${path}`);

const pageTarget = async () => {
  for (let i = 0; i < 100; i += 1) {
    const list = await text(`http://127.0.0.1:${PORT}/json`).then(JSON.parse).catch(() => []);
    const page = list.find((t) => t.type === 'page');
    if (page) return page.webSocketDebuggerUrl;
    await sleep(100);
  }
  throw new Error('Chromium이 준비되지 않음');
};

const connect = async (url) => {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    waiting.get(id)?.(error ? { error } : result);
    waiting.delete(id);
  };
  let last = 0;
  return (method, params = {}) => new Promise((resolve) => {
    last += 1;
    waiting.set(last, resolve);
    socket.send(JSON.stringify({ id: last, method, params }));
  });
};

const launch = async (spki, profile) => {
  const child = spawn('chromium', [
    '--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`, `--host-resolver-rules=MAP shop.test ${SERVER}, MAP * ~NOTFOUND, EXCLUDE ${SERVER}`,
    '--disable-background-networking', '--disable-component-update', '--no-first-run',
    // 실험용 인증서 하나만 믿게 한다.
    `--ignore-certificate-errors-spki-list=${spki}`,
    // 공개된 루트가 아닌 인증서는 QUIC에서 따로 거절된다. 이 호스트만 허용한다. 9번 포트는 쓰지 않는다.
    '--origin-to-force-quic-on=shop.test:9', 'about:blank',
  ], { stdio: 'ignore' });
  const send = await connect(await pageTarget());
  const close = async () => {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    send('Browser.close');
    await exited;
  };
  return { send, close };
};

const run = async (send, expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
  return result.value;
};

const waitForPage = async (send) => {
  for (let i = 0; i < 100; i += 1) {
    if (await run(send, `document.title === 'shop' && document.readyState === 'complete'`)) return;
    await sleep(100);
  }
  throw new Error('화면이 열리지 않음');
};

const visit = async (send) => {
  await send('Page.navigate', { url: PAGE });
  await waitForPage(send);
  return run(send, `(() => { const e = performance.getEntriesByType('navigation')[0];
    return e.nextHopProtocol + ' ' + Math.round(e.responseEnd) + 'ms'; })()`);
};

let serial = 0;
const request = (send) => {
  serial += 1;
  return run(send, `(async () => {
    const url = '/body?size=100&n=${serial}';
    const start = performance.now();
    const done = await fetch(url, { signal: AbortSignal.timeout(40000) }).then((r) => r.text()).then(() => true, () => false);
    const took = Math.round(performance.now() - start) + 'ms';
    if (!done) return '실패 ' + took;
    const entry = performance.getEntriesByType('resource').find((e) => e.name.endsWith(url));
    return entry.nextHopProtocol + ' ' + took;
  })()`);
};

const requests = async (send, count) => {
  const seen = [];
  for (let i = 0; i < count; i += 1) {
    await sleep(500);
    seen.push(await request(send));
  }
  return seen;
};

const withProfile = async (use) => {
  const profile = mkdtempSync('/tmp/profile-');
  try {
    return await use(profile);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
};

const withBrowser = async (spki, profile, use) => {
  const { send, close } = await launch(spki, profile);
  const seen = await use(send);
  await close();
  return seen;
};

const firstVisit = (mode) => (spki) => withProfile(async (profile) => {
  await control(`/udp?mode=${mode}`);
  return withBrowser(spki, profile, async (send) => [await visit(send), ...await requests(send, 3)]);
});

// HTTP/3를 쓰던 브라우저를 닫고, UDP가 막힌 망에서 같은 프로필로 다시 연다.
const revisit = (spki) => withProfile(async (profile) => {
  await control('/udp?mode=open');
  await withBrowser(spki, profile, async (send) => {
    await visit(send);
    return requests(send, 3);
  });
  await control('/udp?mode=drop');
  return withBrowser(spki, profile, async (send) => [await visit(send), ...await requests(send, 3)]);
});

// HTTP/3 연결을 쓰는 도중에 UDP를 막는다.
const midway = (spki) => withProfile(async (profile) => {
  await control('/udp?mode=open');
  return withBrowser(spki, profile, async (send) => {
    await visit(send);
    const before = await requests(send, 2);
    await control('/udp?mode=drop');
    return [before.at(-1), ...await requests(send, 3)];
  });
});

execFileSync('ip', ['route', 'replace', FAR, 'via', ROUTER]);
await control('/net?oneway=20&loss=0');
const spki = await text(`http://${SERVER}:8080/spki`);
const CASES = {
  'UDP 열림, 첫 방문': firstVisit('open'),
  'UDP 막힘, 첫 방문': firstVisit('drop'),
  'UDP 막힘, 재방문': revisit,
  '쓰는 도중 막힘': midway,
};
console.log('상황\t첫 화면\t요청 1\t요청 2\t요청 3');
for (const [label, measure] of Object.entries(CASES)) {
  console.log([label, ...await measure(spki)].join('\t'));
}
await control('/udp?mode=open');
process.exit(0);
