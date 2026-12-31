// 이미 있는 자원을 코드로 데려올 때의 계획을 본다. 호스트에서 돌린다.
// 큐 대신 time_offset을 쓴다. triggers는 바꾸면 다시 만드는 칸(이름), 날수는 고칠 수 있는 칸(보관 기간)이다.
import { readFileSync } from 'node:fs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const VERSIONS = readFileSync(new URL('../tf-common/time/versions.tf', import.meta.url), 'utf8');
const book = openChapter('infra-code/07-import');
const IMPORT = book.codeOf('콘솔에서 만든 큐를 데려오기');
const REMOVED = book.codeOf('지우지 않고 놓아 주기');
const DAY = 86_400;
const DEFAULT_DAYS = 4;
const REAL = { name: 'orders', days: 14 };
const BASE = '2024-01-01T00:00:00Z';
const REAL_ID = `${BASE},0,0,${REAL.days},0,0,0`;
// 데려온 자원의 triggers는 비어 있다. 지금 이름과 같으면 비워 두고, 다르면 채운다.
const triggersOf = (name) => (name === REAL.name ? '{}' : `{ name = "${name}" }`);

// 원고의 큐 코드를 흉내 자원의 코드로 옮긴다. 적지 않은 보관 기간은 SQS의 기본값인 4일이 된다.
const translate = (code) => code
  .replaceAll('aws_sqs_queue', 'time_offset')
  .replace(/id = ".*"/, `id = "${REAL_ID}"`)
  .replace(/resource "time_offset" "orders" {[^}]*}/, (block) => {
    const name = /name += "([^"]+)"/.exec(block)[1];
    const seconds = /message_retention_seconds = (\d+)/.exec(block)?.[1];
    const days = seconds ? Number(seconds) / DAY : DEFAULT_DAYS;
    return `resource "time_offset" "orders" {\n  base_rfc3339 = "${BASE}"\n  offset_days = ${days}\n  triggers = ${triggersOf(name)}\n${ZEROS}}`;
  });
const ZEROS = '  offset_years = 0\n  offset_months = 0\n  offset_hours = 0\n  offset_minutes = 0\n  offset_seconds = 0\n';

const withDesk = (work) => {
  const lab = startLab('node-pg-tf-import');
  let count = 0;
  const open = (code = '') => {
    const desk = lab.desk(`case${count += 1}`);
    desk.write({ 'versions.tf': VERSIONS, 'main.tf': translate(code) });
    desk.init();
    return desk;
  };
  try { return work(open); } finally { lab.stop(); }
};
const words = (desk, options = '') => {
  const plan = desk.plan(options);
  const brought = plan.resource_changes?.some(({ change }) => change.importing) ? ['데려옴'] : [];
  return [...brought, ...Object.values(changesOf(plan))].join(', ') || '없음';
};
const RETENTION = /\n +message_retention_seconds = .*/;
const BLOCK = /import {[^}]*}\n\n/;

const CODES = [
  ['지금 값과 똑같이 적음', IMPORT],
  ['보관 기간을 적지 않음', IMPORT.replace(RETENTION, '')],
  ['이름을 새 규칙으로 적음', IMPORT.replace('"orders"\n', '"shop-orders"\n')],
  ['데려온다는 블록을 빠뜨림', IMPORT.replace(BLOCK, '')],
];
export const T1 = () => withDesk((open) => CODES.map(([name, code]) => [name, words(open(code))]));

const LATER = [
  ['데려온다는 블록을 그대로 둠', IMPORT],
  ['데려온다는 블록만 지움', IMPORT.replace(BLOCK, '')],
  ['자원의 코드까지 지움', ''],
  ['자원 대신 놓아 준다고 적음', REMOVED],
];
// 데려온 다음 날 코드를 고치고 다시 계획한다
export const T2 = () => withDesk((open) => LATER.map(([name, code]) => {
  const desk = open(IMPORT);
  desk.plan(); desk.apply();
  desk.write({ 'main.tf': translate(code) });
  return [name, words(desk)];
}));
