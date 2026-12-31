// 원고의 표와 코드를 그대로 실행해 견준다. 파드의 상태 이름(OOMKilled, Evicted)은 공식 문서로만 확인했다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { runScene } from '../airflow-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const NAME = 'node-pg-batch-airflow-pod';
const PROVIDERS = fileURLToPath(new URL('../airflow-common/.providers', import.meta.url));
const book = openChapter('batch/16-airflow-pod');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let lab;
before(async () => { lab = await startLab({ name: NAME, dbMemory: 256, appMemory: 64 }); });
after(() => lab?.stop());

const reset = () => lab.sql(`DROP TABLE IF EXISTS chunks, chunk_sums;
  CREATE TABLE chunks (run_no int, chunk_no int, status text DEFAULT 'ready', PRIMARY KEY (run_no, chunk_no));
  CREATE TABLE chunk_sums (run_no int, chunk_no int, seller_id text, amount int, PRIMARY KEY (run_no, chunk_no, seller_id));
  INSERT INTO chunks SELECT 1, n FROM generate_series(1, 10) n`);
const doneChunks = () => Number(lab.sql("SELECT count(*) FROM chunks WHERE status = 'done'"));

// 파드 대신 컨테이너 하나를 한도 128MiB로 띄운다. 요청과 한도를 함께 보려는 것이 아니라 끝난 뒤의 표시만 본다.
const settle = async (way, nodeOptions = []) => {
  const mounts = docker('inspect', '--format', '{{range .Mounts}}{{.Source}}:{{.Destination}}:ro\n{{end}}', lab.app).split('\n').flatMap((mount) => ['-v', mount]);
  const id = docker('run', '-d', '--name', `${NAME}-run`, '--init', '--network', `container:${lab.db}`, '--memory', '128m', '--memory-swap', '128m', '--pids-limit', '64', ...mounts,
    '-e', 'PGHOST=127.0.0.1', '-e', 'PGUSER=postgres', '-e', 'PGDATABASE=postgres', 'node:24.22.2-alpine', 'timeout', '60', 'node', ...nodeOptions, '/work/labs/batch-airflow-pod/settle.mjs', way);
  try {
    for (let i = 0; way === 'killed' && i < 100 && !docker('logs', id).includes('waiting'); i += 1) await sleep(100);
    if (way === 'killed') docker('kill', '--signal', 'KILL', id);
    const code = Number(docker('wait', id));
    return { code, oom: docker('inspect', '--format', '{{.State.OOMKilled}}', id) === 'true', out: docker('logs', id) };
  } finally {
    docker('rm', '-f', id);
  }
};

test('표: 137은 메모리 초과 표시와 함께 봐야 하고, 끝난 묶음은 남는다', async () => {
  const ways = [['limit'], ['killed'], ['heap', ['--max-old-space-size=32']]];
  const found = [];
  for (const way of ways) {
    reset();
    const { code, oom } = await settle(...way);
    const kept = doneChunks();
    const again = await settle('finished');
    assert.deepEqual([again.code, doneChunks(), lab.sql('SELECT sum(amount) FROM chunk_sums')], [0, 10, '1000']);
    found.push([String(code), oom ? '있음' : '없음', `${kept}개`, `${JSON.parse(again.out)}개`]);
  }
  assert.deepEqual(found, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('원고의 태스크는 실패한 파드를 남기고 메모리의 요청과 한도가 같다', { skip: !existsSync(PROVIDERS) && '프로바이더를 받아 두지 않음' }, () => {
  const { defaults, settle: ours, pod, arguments: args } = runScene(NAME, 'batch-airflow-pod/scenes.py', 'spec');
  assert.deepEqual(defaults, ['delete_pod', 120, 120, false, true]);
  assert.deepEqual(ours, ['delete_succeeded_pod', true]);
  assert.deepEqual(args, ['2026-12-28']);
  assert.deepEqual(pod, ['Never', 3 * 3600, { memory: '512Mi' }, { memory: '512Mi' }]);
});
