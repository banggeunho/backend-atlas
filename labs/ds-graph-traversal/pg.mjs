// PostgreSQL 컨테이너 안에서 본문의 SQL과 동시에 옮기는 상황을 확인한다. run.sh가 띄우고 지운다.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { code as bookCode } from './chapter.mjs';

// run.sh가 만든 컨테이너의 ID
const [, , CONTAINER] = process.argv;
if (!CONTAINER) throw new Error('run.sh로 실행한다');
// 오류와 결과를 컨테이너 안에서 한 줄기로 합친다. 따로 받으면 오류가 끝 표시보다 늦게 와서 놓친다.
const PSQL = "exec psql -U postgres -X -q -A -t -F '\t' -v VERBOSITY=verbose 2>&1";
const ARGS = ['exec', '-i', CONTAINER, 'sh', '-c', PSQL];
const once = (sql) => {
  const { stdout } = spawnSync('docker', ARGS, { input: sql, encoding: 'utf8', timeout: 60_000 });
  return stdout.replace(/^(LOCATION|DETAIL|HINT|CONTEXT|SCHEMA NAME|TABLE NAME|CONSTRAINT NAME):.*\n?/gm, '').trim();
};
const results = {};
const keep = (title, value) => {
  results[title] = value;
  console.log(`\n## ${title}\n${typeof value === 'string' ? value : JSON.stringify(value)}`);
};
const show = (title, sql) => keep(title, once(sql));

const session = () => {
  const child = spawn('docker', ARGS);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  let n = 0;
  const send = (sql) => {
    n += 1;
    const mark = `--done${n}--`;
    const from = out.length;
    child.stdin.write(`${sql}\n\\echo ${mark}\n`);
    return new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => { clearInterval(poll); reject(new Error(`응답 없음: ${sql}`)); }, 15_000);
      const poll = setInterval(() => {
        const at = out.indexOf(mark, from);
        if (at < 0) return;
        clearInterval(poll); clearTimeout(giveUp);
        resolve(out.slice(from, at).trim());
      }, 10);
    });
  };
  return { send, end: () => child.stdin.end() };
};

const reset = () => once('UPDATE category c SET parent_id = v.p FROM (VALUES (1,NULL::int),(2,1),(3,2),(4,3),(5,NULL),(6,5)) v(id,p) WHERE c.id = v.id;');
const check = (id, parent) => `
WITH RECURSIVE up AS (
  SELECT id, parent_id FROM category WHERE id = ${parent}
  UNION ALL
  SELECT c.id, c.parent_id FROM category c JOIN up ON c.id = up.parent_id
) CYCLE id SET is_cycle USING trail
SELECT count(*) FROM up WHERE id = ${id};`;
const move = (id, parent) => `UPDATE category SET parent_id = ${parent} WHERE id = ${id};`;
const tree = () => once("SELECT string_agg(id || '>' || coalesce(parent_id::text,'-'), ' ' ORDER BY id) FROM category;");
const code = (text) => text.match(/ERROR:\s+(\w+)/)?.[1] ?? 'ok';

// 한쪽은 의류(1)를 부츠(6) 아래로, 다른 쪽은 신발(5)을 아우터(2) 아래로 옮긴다.
const race = async ({ isolation, before = () => '' }) => {
  reset();
  const [a, b] = [session(), session()];
  const jobs = [[a, 1, 6], [b, 5, 2]];
  for (const [s] of jobs) await s.send(`BEGIN ISOLATION LEVEL ${isolation};`);
  const run = async ([s, id, parent]) => {
    const locked = await s.send(before(id, parent) || 'SELECT 1;');
    const found = await s.send(check(id, parent));
    return { locked: code(locked), found };
  };
  const waits = jobs.map(run);
  // 락이 있으면 두 번째는 첫 번째가 커밋할 때까지 여기서 기다린다.
  const first = await Promise.race(waits.map((w, i) => w.then((r) => ({ ...r, i }))));
  const finish = async (i, r) => {
    const [s, id, parent] = jobs[i];
    if (r.found !== '0') { await s.send('ROLLBACK;'); return '검사에서 거절'; }
    const wrote = code(await s.send(move(id, parent)));
    const committed = code(await s.send('COMMIT;'));
    // 오류가 난 트랜잭션의 COMMIT은 오류 없이 ROLLBACK된다.
    const failed = [wrote, committed].find((c) => c !== 'ok');
    return failed ? `오류 ${failed}` : '성공';
  };
  const other = 1 - first.i;
  const settled = await Promise.race([waits[other], new Promise((r) => { setTimeout(() => r(null), 700); })]);
  const one = await finish(first.i, first);
  const two = await finish(other, settled ?? await waits[other]);
  a.end(); b.end();
  return { first: one, second: two, cycle: once(book.find) !== '' };
};
// 같은 상황을 여러 번 되풀이해 결과의 종류와 횟수를 남긴다.
const repeat = async (title, times, options) => {
  const seen = {};
  for (let i = 0; i < times; i += 1) {
    const { first, second, cycle } = await race(options);
    const kind = [first, second, cycle ? '생김' : '없음'].join(' / ');
    seen[kind] = (seen[kind] ?? 0) + 1;
  }
  keep(title, seen);
};

// 원고에 실린 SQL을 그대로 실행한다. 순환에서 끝나지 않는 쿼리는 CYCLE을 뺀 것이다.
const book = {
  up: bookCode('순환에서 멈추는 경로 조회 (PostgreSQL)'),
  move: bookCode('락을 얻은 뒤 검사하고 옮기기'),
  find: bookCode('순환에 든 카테고리 모두 찾기'),
  down: `WITH RECURSIVE down AS (
    SELECT id, name FROM category WHERE parent_id IS NULL
    UNION ALL
    SELECT c.id, c.name FROM category c JOIN down ON c.parent_id = down.id
  ) SELECT id, name FROM down ORDER BY id;`,
};
book.loop = book.up.replace(' CYCLE id SET is_cycle USING trail', '').replace(', is_cycle', '').replace(/\s*ORDER BY depth;/, '');
results.sql = { up: book.up, move: book.move, find: book.find };
console.log(once('SHOW server_version;'), once(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')));

show('정상일 때 위로', book.up);
once(move(2, 3));
show('순환: 200줄만 받아 보기', `SELECT count(*), count(DISTINCT id) FROM (${book.loop.replace(/;\s*$/, '')} LIMIT 200) t;`);
show('순환: 정렬하면 제한 시간에 끊김', `SET statement_timeout='2s'; ${book.loop.replace(/;\s*$/, '')} ORDER BY depth;`);
show('순환: LIMIT이 있어도 정렬하면 끊김', `SET statement_timeout='2s'; ${book.loop.replace(/;\s*$/, '')} ORDER BY depth LIMIT 10;`);
show('순환: 임시 파일 한도 20MB', `SET statement_timeout='20s'; SET temp_file_limit='20MB'; ${book.loop.replace(/;\s*$/, '')} ORDER BY depth;`);
show('CYCLE', book.up);
show('위에서 아래로: 순환은 나오지 않는다', book.down);
show('순환에 든 카테고리 찾기', book.find);
show('자기 자신 CHECK', 'ALTER TABLE category ADD CHECK (id <> parent_id); UPDATE category SET parent_id = 5 WHERE id = 5;');
show('CHECK는 두 단계 순환을 막지 못한다', 'SELECT id, parent_id FROM category WHERE id IN (2,3) ORDER BY id;');

const bundle = (union, cycle) => `
WITH RECURSIVE b AS (
  SELECT 0 AS id
  ${union}
  SELECT i.child_id FROM b JOIN bundle_item i ON i.bundle_id = b.id
) ${cycle}
SELECT count(*), count(DISTINCT id) FROM b;`;
show('겹치는 묶음 10층: UNION ALL', bundle('UNION ALL', ''));
show('겹치는 묶음 10층: CYCLE', bundle('UNION ALL', 'CYCLE id SET c USING p'));
show('겹치는 묶음 10층: UNION', bundle('UNION', ''));
show('순환 + UNION(번호만)', `WITH RECURSIVE up AS (SELECT 4 AS id UNION SELECT c.parent_id FROM up JOIN category c ON c.id = up.id WHERE c.parent_id IS NOT NULL) SELECT id FROM up;`);
show('순환 + UNION(깊이 포함)', `SET statement_timeout='2s'; WITH RECURSIVE up AS (SELECT 4 AS id, 1 AS depth UNION SELECT c.parent_id, depth+1 FROM up JOIN category c ON c.id = up.id WHERE c.parent_id IS NOT NULL) SELECT count(*) FROM up;`);

show('UNION으로 바꾼 경로 조회(깊이 포함)', `SET statement_timeout='2s'; ${book.loop.replace('UNION ALL', 'UNION')} ORDER BY depth;`);
show('제한 시간의 기본값', 'SHOW statement_timeout; SHOW temp_file_limit; SHOW default_transaction_isolation;');
show('ltree: 아우터를 신발 아래로', `
CREATE EXTENSION ltree;
CREATE TABLE tree (id int PRIMARY KEY, path ltree);
INSERT INTO tree VALUES (1,'1'),(2,'1.2'),(3,'1.2.3'),(4,'1.2.3.4'),(5,'5'),(6,'5.6');
WITH changed AS (
  UPDATE tree SET path = '5' || subpath(path, nlevel('1.2') - 1) WHERE path <@ '1.2' RETURNING id, path)
SELECT id, path FROM changed ORDER BY id;`);

reset();
show('본문의 옮기기: 거절', `${book.move.replaceAll(':id', '2').replaceAll(':parent', '3')}`);
keep('거절 뒤의 표', tree());
show('본문의 옮기기: 허용', `${book.move.replaceAll(':id', '2').replaceAll(':parent', '5')}`);
keep('허용 뒤의 표', tree());
show('본문의 옮기기: 없는 부모', `${book.move.replaceAll(':id', '2').replaceAll(':parent', '99')}`);

// 부모가 여럿인 표에서도 본문의 진단 쿼리가 끝나는지 본다.
const findIn = (view) => book.find.replaceAll('category', view);
show('진단 쿼리: 겹치는 20층', `SET statement_timeout='10s'; ${findIn('many_parents')}`);
once('INSERT INTO bundle_deep VALUES (39, 0);');
// 의심되는 항목 하나에서만 출발한다. 0은 순환에 들었고, 40은 순환에 매달려 있기만 하다.
const findFrom = (view, id) => findIn(view).replace('WHERE parent_id IS NOT NULL', `WHERE parent_id IS NOT NULL AND id = ${id}`);
keep('진단 쿼리: 한 곳에서만 출발', [0, 40].map((id) => once(findFrom('many_parents', id))));
// 일렬로 이어진 카테고리에서 중간 결과가 몇 줄이 되는지 센다.
once('CREATE TABLE chain AS SELECT n AS id, nullif(n - 1, 0) AS parent_id FROM generate_series(1, 1000) n; CREATE UNIQUE INDEX ON chain (id);');
const countPairs = findIn('chain').replace(/SELECT start_id AS id FROM up[\s\S]*$/, 'SELECT count(*) FROM up;');
keep('진단 쿼리: 일렬 1,000개의 중간 결과', once(countPairs));
once('UPDATE chain SET parent_id = 1000 WHERE id = 1;');
keep('진단 쿼리: 1,000개가 한 순환일 때의 중간 결과', once(countPairs));
keep('진단 쿼리: 겹치는 20층에 순환을 더함', once(`SET statement_timeout='10s'; ${findIn('many_parents')}`).split('\n').length);

const rowLocks = (id, parent) => `SELECT id FROM category WHERE id IN (${id},${parent}) ORDER BY id FOR UPDATE;`;
const treeLock = () => 'SELECT pg_advisory_xact_lock(4201);';
await repeat('동시에: 검사만', 20, { isolation: 'READ COMMITTED' });
await repeat('동시에: 두 행 락', 20, { isolation: 'READ COMMITTED', before: rowLocks });
await repeat('동시에: 락 하나', 20, { isolation: 'READ COMMITTED', before: treeLock });
// 아래 셋은 본문에 싣지 않는다. 옮기는 SQL이 READ COMMITTED를 적은 까닭을 확인한다.
await repeat('동시에: 검사만, REPEATABLE READ', 5, { isolation: 'REPEATABLE READ' });
await repeat('동시에: 락 하나, REPEATABLE READ', 5, { isolation: 'REPEATABLE READ', before: treeLock });
await repeat('동시에: 검사만, SERIALIZABLE', 40, { isolation: 'SERIALIZABLE' });

// 락과 검사를 한 SQL로 합치면 락을 기다리기 전에 본 데이터로 검사한다.
const joined = (id, parent) => `
WITH RECURSIVE held AS MATERIALIZED (SELECT pg_advisory_xact_lock(4201)),
up AS (
  SELECT c.id, c.parent_id FROM held, category c WHERE c.id = ${parent}
  UNION ALL
  SELECT c.id, c.parent_id FROM category c JOIN up ON c.id = up.parent_id
) CYCLE id SET is_cycle USING trail
UPDATE category SET parent_id = ${parent}
WHERE id = ${id} AND NOT EXISTS (SELECT 1 FROM up WHERE up.id = ${id});`;
const bookMove = (id, parent) => book.move.replaceAll(':id', id).replaceAll(':parent', parent)
  .replace(/^BEGIN.*$/m, '').replace(/^COMMIT;$/m, '');
const inOrder = async (title, sqlOf) => {
  reset();
  const [a, b] = [session(), session()];
  for (const s of [a, b]) await s.send('BEGIN ISOLATION LEVEL READ COMMITTED;');
  await a.send(sqlOf(1, 6));
  const waiting = b.send(sqlOf(5, 2));
  await new Promise((r) => { setTimeout(r, 700); });
  await a.send('COMMIT;');
  await waiting;
  await b.send('COMMIT;');
  a.end(); b.end();
  keep(title, { tree: tree(), cycle: once(book.find) !== '' });
};
await inOrder('본문의 옮기기: 동시에', bookMove);
await inOrder('락과 검사를 한 SQL로: 동시에', joined);

writeFileSync(new URL('./pg-result.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
