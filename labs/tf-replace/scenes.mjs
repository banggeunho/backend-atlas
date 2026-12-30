// 큐를 다시 만들게 하고, 지우고 만드는 순서와 그동안 큐가 있었는지를 적는다. 호스트에서 돌린다.
// 파일 하나가 큐 하나다. AWS처럼 같은 이름의 큐가 있으면 만들지 못한다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const CODE = openChapter('infra-code/02-replace').codeOf('이름과 종류를 바꾸면 다시 만드는 큐');
const MAKE = 'mkdir -p real; [ ! -e "real/$1" ] && touch "real/$1"';
// 지울 때의 명령은 create_before_destroy를 켜면 돌지 않는다. 순서는 Terraform이 적은 줄에서 읽는다.
const DROP = 'rm "real/$1"';
const SCRIPTS = { 'make.sh': MAKE, 'drop.sh': DROP };
const HOOKS = `
  provisioner "local-exec" {
    command = "sh make.sh \${self.input}"
  }
  provisioner "local-exec" {
    when    = destroy
    command = "sh drop.sh \${self.input}"
  }
}`;
const code = ({ name = 'orders', kind = 'standard', life = '', address = 'queue' } = {}) => CODE
  .replaceAll('"orders"', `"${name}"`).replace('"standard"', `"${kind}"`).replace('"queue"', `"${address}"`)
  .replace(/\n}$/, `\n${life}${HOOKS}`);
const lifecycle = (line) => `  lifecycle {\n    ${line}\n  }`;

// 자리마다 새로 만들어 앞의 일이 섞이지 않게 한다
const withDesk = (work) => {
  const lab = startLab('node-pg-tf-replace');
  let count = 0;
  const fresh = (options) => {
    const desk = lab.desk(`shop${count += 1}`);
    desk.write({ ...SCRIPTS, 'main.tf': code(options) });
    desk.init(); desk.plan(); desk.apply();
    return desk;
  };
  try { return work(fresh); } finally { lab.stop(); }
};
const stepsOf = (out) => [...out.matchAll(/queue(?: \(deposed object \w+\))?: (Creating|Destroying)\.\.\./g)].map(([, word]) => (word === 'Creating' ? '만듦' : '지움'));

const FIRST = lifecycle('create_before_destroy = true');
const ORDERS = [
  ['기본', {}, { kind: 'fifo' }],
  ['먼저 만들기만 켬', { life: FIRST }, { kind: 'fifo', life: FIRST }],
  ['먼저 만들고 이름도 새로', { life: FIRST }, { name: 'orders-2', kind: 'fifo', life: FIRST }],
];
export const T1 = () => withDesk((fresh) => ORDERS.map(([name, before, after]) => {
  const desk = fresh(before);
  desk.write({ 'main.tf': code(after) });
  desk.plan();
  const done = desk.sh('terraform apply -input=false .plan');
  const steps = stepsOf(done.out);
  return [name, done.code === 0 ? steps.join(' → ') : '만들다 실패', steps[0] === '지움' ? '있음' : '없음', done.code === 0 ? '새 큐' : '적용이 오류로 멈춤'];
}));

const GUARD = lifecycle('prevent_destroy = true');
const FORGET = 'removed {\n  from = terraform_data.queue\n  lifecycle {\n    destroy = false\n  }\n}\n';
const EDITS = [
  ['큐의 이름을 바꿈', (life) => code({ name: 'shop-orders', life })],
  ['자원의 주소를 바꿈', (life) => code({ address: 'main', life })],
  ['블록을 통째로 지움', () => ''],
  ['블록을 지우고 잊는다고 적음', () => FORGET],
];
const verdict = (desk) => {
  const done = desk.sh('terraform plan -input=false -out=.plan');
  if (/cannot be destroyed/.test(done.err)) return '오류로 멈춤';
  if (done.code !== 0) throw new Error(done.err);
  return Object.values(changesOf(JSON.parse(desk.must('terraform show -json .plan')))).sort().join(', ');
};
export const T2 = () => withDesk((fresh) => EDITS.map(([name, edit]) => [name, ...['', GUARD].map((life) => {
  const desk = fresh({ life });
  desk.write({ 'main.tf': edit(life) });
  return verdict(desk);
})]));
