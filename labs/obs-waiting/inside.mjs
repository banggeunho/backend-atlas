// 하나가 행을 쥔 채 쉬고 둘이 기다릴 때, 원고의 조회가 무엇을 보여 주는지 본다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const change = 'UPDATE orders SET n = n + 1 WHERE id = 1';
const [owner, first, second, watch] = await Promise.all(['owner', 'first', 'second', 'watch'].map((name) => session(name)));
await owner.rows('BEGIN');
await owner.rows(change);
const waiting = [first, second].map((one) => one.rows(change));
await waitBlocked(watch, first.pid, second.pid);
const queries = openChapter('observability/06-waiting').codeOf('DB 안에서 기다리는 연결 보기').split(/\n\n(?=--)/);
const rows = await watch.rows(queries[0]);
const blocked = await watch.rows(queries[1]);
report({ blocked, pids: [owner.pid, first.pid, second.pid], seen: rows.sort((a, b) => `${a.state}${a.wait_event_type}`.localeCompare(`${b.state}${b.wait_event_type}`)) });
await owner.rows('COMMIT');
await Promise.all(waiting);
await Promise.all([owner, first, second, watch].map((one) => one.end()));
