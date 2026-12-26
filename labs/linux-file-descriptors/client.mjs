import { once } from 'node:events';
import { get } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { oneOf, positiveInteger } from './settings.mjs';

const TIMEOUT_MS = 5_000;
const [host, how, times] = process.argv.slice(2);
if (!host) throw new Error('사용법: node client.mjs <서버> finish|cancel|early <횟수>');

const finish = (res, done) => res.resume().on('end', () => done('받음'));
// 첫 조각만 받고 연결을 끊는다.
const cancel = (res, done) => res.once('data', () => {
  res.destroy();
  done('중간에 끊음');
});
const ignore = () => {};
const readBody = (res, done) => {
  let body = '';
  res.setEncoding('utf8').on('data', (text) => { body += text; }).on('end', () => done(`${res.statusCode} ${body}`));
};

// 요청을 보내자마자, 서버가 파일을 만드는 동안 끊는다. 다음 요청과 겹치지 않게 서버가 마칠 시간을 준다.
const cancelEarly = async () => {
  const req = get({ host, port: 3000, path: '/report', agent: false }, ignore).on('error', ignore);
  await once(req, 'finish');
  req.destroy();
  await setTimeout(50);
  return '보내기 전에 끊음';
};

const request = (path, onOk) => new Promise((resolve) => {
  const req = get({ host, port: 3000, path, agent: false, timeout: TIMEOUT_MS }, (res) =>
    (res.statusCode === 200 ? onOk : readBody)(res, resolve));
  req.on('timeout', () => req.destroy(new Error('시간 초과')));
  req.on('error', (error) => resolve(error.code ?? error.message));
});

const waitReady = async () => {
  for (let i = 0; i < 50; i += 1) {
    if (await request('/health', finish) === '받음') return;
    await setTimeout(100);
  }
  throw new Error(`${host}가 준비되지 않음`);
};

const download = oneOf('받는 방법', how, {
  finish: () => request('/report', finish),
  cancel: () => request('/report', cancel),
  early: cancelEarly,
});
const total = positiveInteger('횟수', times);
await waitReady();
const counts = {};
for (let i = 0; i < total; i += 1) {
  const result = await download();
  counts[result] = (counts[result] ?? 0) + 1;
}
console.log(Object.entries(counts).map(([result, count]) => `${result} ${count}번`).join(', '));
