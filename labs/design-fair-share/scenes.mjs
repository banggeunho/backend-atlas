// 큰 판매자의 일 1만 개와 작은 판매자 스무 명의 일이 한 큐에 있을 때 꺼내는 순서에 따라 기다리는 시간을 센다. 고르는 쿼리는 PostgreSQL에서 돌린다.
import { withSource } from '../flow-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/09-fair-share');
const [BIG, SMALL, EACH, WORKERS] = [10_000, 20, 5, 10];
const make = () => [
  ...Array.from({ length: BIG }, (_, id) => ({ id, seller: 0 })),
  ...Array.from({ length: SMALL * EACH }, (_, index) => ({ id: BIG + index, seller: 1 + (index % SMALL) })),
];
const label = (seconds) => (seconds < 60 ? `${seconds}초` : `${Math.round(seconds / 60)}분`);
const finish = (order) => {
  const end = { small: 0, big: 0 };
  order.forEach(({ seller }, index) => { end[seller ? 'small' : 'big'] = Math.floor(index / WORKERS) + 1; });
  return end;
};
const turns = (jobs) => { const seen = new Map(); return jobs.map((job) => { const turn = (seen.get(job.seller) ?? 0) + 1; seen.set(job.seller, turn); return { ...job, turn }; }).sort((a, b) => a.turn - b.turn || a.id - b.id); };
/** 한 판매자에게는 일꾼 열 가운데 여덟까지만 준다. 1초마다 열 자리를 새로 채운다 */
const capped = async (jobs) => {
  const { pick } = await book.evaluate('한 판매자의 몫을 넘지 않게 고르기', {}, ['pick']);
  const lines = { big: jobs.filter(({ seller }) => !seller), small: jobs.filter(({ seller }) => seller) };
  const next = { big: 0, small: 0 };
  const end = { big: 0, small: 0 };
  for (let second = 1; next.big < lines.big.length || next.small < lines.small.length; second += 1) {
    const running = new Map();
    for (let slot = 0; slot < WORKERS; slot += 1) {
      const job = pick([lines.big[next.big], lines.small[next.small]].filter(Boolean), running, 8);
      if (!job) break;
      running.set(job.seller, (running.get(job.seller) ?? 0) + 1);
      const kind = job.seller ? 'small' : 'big';
      next[kind] += 1;
      end[kind] = second;
    }
  }
  return end;
};
export const T1 = async () => {
  const jobs = make();
  const rows = [['먼저 온 차례대로', finish(jobs)], ['한 판매자에 여덟까지', await capped(jobs)], ['판매자마다 돌아가며', finish(turns(jobs))]];
  return rows.map(([name, { small, big }]) => [name, label(small), label(big)]);
};
export const picked = () => withSource(async (db) => {
  db.run(`CREATE TABLE job (id bigint PRIMARY KEY, seller_id int NOT NULL, state text NOT NULL DEFAULT 'ready');
INSERT INTO job SELECT g, 0 FROM generate_series(1, ${BIG}) AS g;
INSERT INTO job SELECT ${BIG} + g, 1 + (g - 1) % ${SMALL} FROM generate_series(1, ${SMALL * EACH}) AS g`);
  const ids = db.rows(book.codeOf('판매자마다 돌아가며 고르기').replace('$1', '42')).map(([id]) => Number(id));
  return { big: ids.filter((id) => id <= BIG).length, small: ids.filter((id) => id > BIG).length };
});
/** 한 번에 count개씩 꺼내 끝내기를 되풀이한다. 하나씩 꺼내면 큰 판매자의 오래된 일이 늘 맨 앞이다 */
export const taken = (count, times) => withSource(async (db) => {
  db.run("CREATE TABLE job (id bigint PRIMARY KEY, seller_id int NOT NULL, state text NOT NULL DEFAULT 'ready'); INSERT INTO job SELECT g, CASE WHEN g <= 1000 THEN 0 ELSE g % 20 + 1 END FROM generate_series(1, 1100) AS g");
  let small = 0;
  for (let turn = 0; turn < times; turn += 1) {
    const ids = db.rows(book.codeOf('판매자마다 돌아가며 고르기').replace('$1', count)).map(([id]) => Number(id));
    small += ids.filter((id) => id > 1000).length;
    db.run(`UPDATE job SET state = 'done' WHERE state = 'ready' AND id IN (${ids})`);
  }
  return small;
});
