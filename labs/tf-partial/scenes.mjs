// 적용이 도중에 멈춘 뒤 실제 자원, 상태, 다음 계획이 어떻게 되는지 본다. 호스트에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/09-partial');
const CODE = book.codeOf('한 번에 만드는 다섯 가지');
const UNTAINT = book.codeOf('살아 있는 것의 표시 떼기');
const NAMES = [
  ['큐', 'terraform_data.queue'], ['기록 저장소', 'terraform_data.log'], ['권한 정책', 'local_file.policy'],
  ['보내는 서버', 'terraform_data.sender'], ['받는 서버', 'terraform_data.worker'],
];

const withLab = (work) => {
  const lab = startLab('node-pg-tf-partial');
  let count = 0;
  try { return work(() => lab.desk(`case${count += 1}`)); } finally { lab.stop(); }
};
const recorded = (desk) => new Map((desk.state().values?.root_module.resources ?? []).map((item) => [item.address, item.tainted ? '믿을 수 없음' : '있음']));
const script = (code) => `#!/bin/sh\nexit ${code}\n`;

// 권한 정책은 만들기를 거절당하고, 받는 서버는 만든 뒤의 확인에서 떨어진다
const broken = (desk) => {
  desk.write({ 'main.tf': CODE, policy: '', 'check.sh': script(1) });
  desk.init(); desk.plan();
  const done = desk.sh('terraform apply -input=false .plan');
  if (done.code !== 1) throw new Error('멈춰야 함');
  const kept = recorded(desk);
  desk.remove('policy');
  desk.write({ 'check.sh': script(0) });
  return kept;
};
export const T1 = () => withLab((open) => {
  const desk = open();
  const kept = broken(desk);
  const next = changesOf(desk.plan());
  return NAMES.map(([name, address]) => [name, kept.get(address) ?? '없음', next[address] ?? '그대로']);
});
export const untainted = () => withLab((open) => {
  const desk = open();
  broken(desk);
  desk.must(UNTAINT);
  return changesOf(desk.plan())['terraform_data.worker'] ?? '그대로';
});

// 만들기가 3초 걸리는 큐. 시작하자마자 실제 자원(파일)이 생기고, 끝나야 상태에 적힌다.
const SLOW = `resource "terraform_data" "queue" {
  input = "orders"
  provisioner "local-exec" {
    command = "echo orders >> real.txt; sleep 3"
  }
}
resource "terraform_data" "sender" {
  input = terraform_data.queue.output
}
`;
const STOPS = [
  ['끝까지 둠', ''],
  ['멈추라고 한 번 알림', 'kill -INT $pid'],
  ['갑자기 꺼짐', 'kill -KILL $pid'],
];
export const T2 = () => withLab((open) => STOPS.map(([name, stop]) => {
  const desk = open();
  desk.write({ 'main.tf': SLOW });
  desk.init(); desk.plan();
  desk.sh(`terraform apply -input=false .plan > log.txt 2>&1 & pid=$!; until [ -s real.txt ]; do sleep 0.1; done; ${stop || ':'}; wait $pid; sleep 4`);
  const kept = recorded(desk);
  const next = changesOf(desk.plan());
  const show = (address) => next[address] ?? '그대로';
  return [name, desk.read('real.txt') ? '있음' : '없음', kept.get('terraform_data.queue') ?? '없음', show('terraform_data.queue'), show('terraform_data.sender')];
}));
// 서로 상관없는 큐 둘을 함께 만들다 갑자기 꺼지면 둘 다 상태에 없다
const TWO = ['a', 'b'].map((name) => `resource "terraform_data" "${name}" {
  provisioner "local-exec" {
    command = "echo ${name} > real-${name}.txt; sleep 3"
  }
}
`).join('');
export const lostTogether = () => withLab((open) => {
  const desk = open();
  desk.write({ 'main.tf': TWO });
  desk.init(); desk.plan();
  desk.sh('terraform apply -input=false .plan > log.txt 2>&1 & pid=$!; until [ -s real-a.txt ] && [ -s real-b.txt ]; do sleep 0.1; done; kill -KILL $pid; wait $pid; sleep 4');
  return recorded(desk).size;
});
