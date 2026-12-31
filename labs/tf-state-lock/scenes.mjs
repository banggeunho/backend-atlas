// 상태를 두는 곳과 락을 바꿔 가며 두 사람이 같은 코드를 적용한다. 호스트에서 돌린다.
// 파일 하나가 실제 큐 하나다. 이름은 만들 때마다 새로 붙어 겹치지 않는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const SHARED = openChapter('infra-code/04-state-lock').codeOf('두 사람이 같은 상태를 보게 하기');
const queue = (name, seconds = 0) => `resource "terraform_data" "${name}" {
  provisioner "local-exec" {
    command = "mkdir -p ../real && mktemp ../real/${name}.XXXXXX && sleep ${seconds}"
  }
}
`;
const withLab = (work) => {
  const lab = startLab('node-pg-tf-state-lock');
  let count = 0;
  // 한 자리에 두 사람의 폴더와 실제 자원을 둔다
  const pair = (files) => {
    const place = `case${count += 1}`;
    const people = ['kim', 'lee'].map((who) => lab.desk(`${place}/${who}`));
    people.forEach((desk) => { desk.write(files); desk.init(); });
    return people;
  };
  try { return work(pair); } finally { lab.stop(); }
};
const realOf = (desk) => desk.sh('ls ../real').out.split('\n').filter(Boolean).length;
const heldBy = (desk) => (desk.state().values?.root_module.resources ?? []).length;

// 둘째는 첫째가 만드는 도중에 시작한다
const together = ([first], options) => {
  const apply = 'terraform apply -input=false -auto-approve';
  const done = first.sh(`(${apply} ${options.first} > one.txt 2>&1; echo $? > one.code) & sleep 1.5; cd ../lee; ${apply} ${options.second} > two.txt 2>&1; echo $? > two.code; wait`);
  if (done.code !== 0) throw new Error(done.err);
};
const outcome = (text) => {
  if (/Error acquiring the state lock/.test(text)) return '락을 못 얻어 멈춤';
  return /0 added/.test(text) ? '바꿀 것이 없었음' : '하나 만듦';
};
const LOCKS = [
  ['락을 끔', { first: '-lock=false', second: '-lock=false' }],
  ['락을 켬', { first: '', second: '' }],
  ['락을 켜고 기다림', { first: '', second: '-lock-timeout=20s' }],
];
export const T2 = () => withLab((pair) => LOCKS.map(([name, options]) => {
  const people = pair({ 'main.tf': `${SHARED}\n${queue('orders', 3)}` });
  together(people, options);
  return [name, outcome(people[1].read('two.txt')), `${realOf(people[0])}개`, `${heldBy(people[0])}개`];
}));

const tally = (plan) => {
  const words = Object.values(changesOf(plan));
  return words.length ? `만듦 ${words.length}` : '바꿀 것이 없음';
};
const CODE = queue('orders') + queue('refunds');
const PLACES = [
  ['저마다의 PC', '', () => {}],
  ['어제 받아 둔 Git의 파일', '', (kim, lee) => lee.write({ 'terraform.tfstate': kim.read('terraform.tfstate') })],
  ['함께 쓰는 한 곳', SHARED, () => {}],
];
// 첫째가 큐 하나를 만든 다음 날 하나를 더한다. 둘째가 같은 코드로 계획한다.
export const T1 = () => withLab((pair) => PLACES.map(([name, backend, copy]) => {
  const [kim, lee] = pair({ 'main.tf': `${backend}\n${queue('orders')}` });
  kim.plan(); kim.apply();
  copy(kim, lee);
  [kim, lee].forEach((desk) => desk.write({ 'main.tf': `${backend}\n${CODE}` }));
  kim.plan(); kim.apply();
  return [name, tally(lee.plan())];
}));
