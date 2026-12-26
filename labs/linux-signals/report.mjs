import { text } from 'node:stream/consumers';
import { onlyResult, parseEvents, parseRequests, summarize } from './evidence.mjs';
import { oneOf } from './settings.mjs';

// 표준 입력: docker events, ---, 서버의 로그, ---, 요청 기록
const [events, log, records] = (await text(process.stdin)).split('---\n').map((part) => part.split('\n').filter(Boolean));
const requests = parseRequests(records);
const { seconds, code, after, cut } = summarize(parseEvents(events), requests);
const heard = log.includes('SIGTERM 받음') ? '있음' : '없음';
const [kind, ...name] = process.argv.slice(2);
const columns = oneOf('표의 종류', kind, {
  launch: () => [heard, `${seconds.toFixed(1)}초`, code, `${after}건`, `${cut}건`],
  grace: () => [onlyResult(requests), `${seconds.toFixed(1)}초`, code],
});
console.log([...name, ...columns()].join('\t'));
