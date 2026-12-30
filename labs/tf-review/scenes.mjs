// 저장한 계획과 다시 세운 계획이 무엇을 바꾸는지, 계획 검사가 무엇을 멈추는지 본다. 호스트에서 돌린다.
// 큐는 terraform_data, 알림 문구는 local_file로 흉내 낸다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/08-review');
export const { review } = await book.evaluate('계획에서 지우는 것을 찾기', {}, ['review']);

const queue = (name, days) => `resource "terraform_data" "${name}" {\n  input = ${days}\n  triggers_replace = "${name}"\n}\n`;
const alarm = (text) => `resource "local_file" "alarm" {\n  filename = "alarm.txt"\n  content = "${text}"\n}\n`;
const BASE = queue('orders', 4) + alarm('한 시간');
const NEXT = queue('orders', 14) + alarm('한 시간');

const withDesk = (work) => {
  const lab = startLab('node-pg-tf-review');
  let count = 0;
  const open = (code) => {
    const desk = lab.desk(`case${count += 1}`);
    desk.write({ 'main.tf': code });
    desk.init(); desk.plan(); desk.apply();
    return desk;
  };
  try { return work(open); } finally { lab.stop(); }
};

const MEANWHILE = [
  ['아무 일 없음', () => {}],
  ['다른 사람이 적용함', (desk) => {
    desk.write({ 'main.tf': BASE + queue('refund', 4) });
    desk.must('terraform apply -input=false -auto-approve');
    desk.write({ 'main.tf': NEXT + queue('refund', 4) });
  }],
  ['다른 변경이 머지됨', (desk) => desk.write({ 'main.tf': NEXT.replace('"orders"\n}', '"orders-v2"\n}') })],
  ['콘솔에서 알림을 지움', (desk) => desk.remove('alarm.txt')],
];
const SEEN = '큐만 고침';
const nameOf = (changes) => (JSON.stringify(changes) === '{"terraform_data.orders":"고침"}' ? SEEN : Object.entries(changes)
  .map(([address, word]) => `${address === 'local_file.alarm' ? '알림' : '큐'} ${word}`).sort().reverse().join(', '));
const planned = (open, happen) => {
  const desk = open(BASE);
  desk.write({ 'main.tf': NEXT });
  desk.plan('-refresh=true');
  desk.must('cp .plan .seen');
  happen(desk);
  return { desk };
};
// 적용하기 앞뒤의 상태와 파일을 견줘, 정말 바뀐 것만 적는다
const realOf = (desk) => ({
  'terraform_data.orders': desk.state().values.root_module.resources.find(({ address }) => address === 'terraform_data.orders').values.input,
  'local_file.alarm': desk.read('alarm.txt'),
});
const applySaved = (open, happen) => {
  const { desk } = planned(open, happen);
  const before = realOf(desk);
  const done = desk.sh('terraform apply -input=false .seen');
  if (done.code === 0) {
    const after = realOf(desk);
    return nameOf(Object.fromEntries(Object.keys(after).filter((key) => after[key] !== before[key]).map((key) => [key, '고침'])));
  }
  if (!done.err.includes('stale')) throw new Error(done.err);
  return '낡았다며 멈춤';
};
const applyAgain = (open, happen) => nameOf(changesOf(planned(open, happen).desk.plan()));
export const T1 = () => withDesk((open) => MEANWHILE.map(([name, happen]) => [name, applySaved(open, happen), applyAgain(open, happen)]));

const KEEP = 'removed {\n  from = terraform_data.orders\n  lifecycle {\n    destroy = false\n  }\n}\n';
const EDITS = [
  ['보관 기간을 고침', NEXT],
  ['큐의 이름을 고침', BASE.replace('"orders"\n}', '"orders-v2"\n}')],
  ['큐를 코드에서 지움', alarm('한 시간')],
  ['큐를 놓아 준다고 적음', KEEP + alarm('한 시간')],
  ['알림의 이름을 고침', queue('orders', 4) + alarm('두 시간')],
];
// 원고의 검사는 AWS의 종류 이름을 보므로 흉내 자원의 종류를 바꿔 넣는다
const asAws = (plan) => ({ resource_changes: plan.resource_changes.map((item) => ({ ...item, type: { terraform_data: 'aws_sqs_queue', local_file: 'aws_cloudwatch_metric_alarm' }[item.type] })) });
export const T2 = () => withDesk((open) => EDITS.map(([name, code]) => {
  const desk = open(BASE);
  desk.write({ 'main.tf': code });
  const plan = desk.plan();
  const [, add, change, destroy] = /Plan: (\d+) to add, (\d+) to change, (\d+) to destroy/.exec(desk.must('terraform show .plan')) ?? [0, 0, 0, 0];
  const { stop, look } = review(asAws(plan));
  return [name, `${add} / ${change} / ${destroy}`, stop.length ? '멈춤' : look.length ? '보여 줌' : '지나감'];
}));
