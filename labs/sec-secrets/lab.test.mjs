// 첫 표는 실제 npm으로, 둘째 표는 비밀번호를 확인하게 한 PostgreSQL에서 다시 만든다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { T1 } from './install.mjs';

const book = openChapter('security/16-secrets');
let lab;
before(async () => {
  lab = await startLab({ name: 'node-pg-tx-sec-secrets' });
  const hba = lab.sql('SHOW hba_file');
  lab.inDb('sed', '-i', '1i host all shop_a,shop_b all scram-sha-256', hba);
  lab.sql('SELECT pg_reload_conf()');
});
after(() => lab?.stop());

test('표: 설치한 패키지가 토큰을 읽는 때', () => assert.deepEqual(book.experimentRows(0), T1()));

test('표: DB 비밀번호를 바꾸는 동안의 연결', async () => {
  const { rows, left } = await lab.run('sec-secrets/scenes.mjs', 'change');
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), rows);
  assert.equal(left, 1);
});

test('원고의 설정: 배포하는 작업은 패키지를 설치하지 않는다', () => {
  const [build, deploy] = book.codeOf('만드는 작업과 올리는 작업 나누기').split('\n  deploy:');
  assert.match(build, /npm ci --ignore-scripts/);
  assert.doesNotMatch(build, /id-token/);
  assert.match(deploy, /id-token: write/);
  assert.doesNotMatch(deploy, /npm/);
});
