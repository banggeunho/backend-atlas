// 비밀번호의 글자가 화면, 계획, 상태에 남는지 찾는다. 호스트에서 돌린다.
// DB는 받은 값을 파일에 적는 terraform_data로, 비밀 저장소는 파일을 읽는 data로 흉내 낸다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/13-secrets');
const MASKED = book.codeOf('화면에서만 가린 비밀번호');
const UNSAVED = book.codeOf('상태에 적지 않는 비밀번호');
const SECRET = 'lab-only-7f3a';
const ENV = { TF_VAR_db_password: SECRET };
const has = (text) => (text?.includes(SECRET) ? '있음' : '없음');

// password는 값을 적어 두는 칸(input), password_wo는 넣기만 하는 칸(명령의 환경 변수)이 된다
const translate = (code) => code.replace(/resource "aws_db_instance" "orders" {[^}]*}/, (block) => {
  const [, value] = /password(?:_wo)? += (.+)/.exec(block);
  const kept = block.includes('password_wo') ? /password_wo_version += (.+)/.exec(block)[1] : value;
  return `resource "terraform_data" "orders" {
  input = ${kept}
  triggers_replace = ${kept}
  provisioner "local-exec" {
    command = "printf %s \\"$PW\\" > db.txt"
    environment = { PW = ${value} }
  }
}`;
});
const FROM_VAULT = `data "local_sensitive_file" "vault" {\n  filename = "vault.txt"\n}\n\n${MASKED
  .replace(/variable [^}]*}\n\n/, '')
  .replace('var.db_password', 'data.local_sensitive_file.vault.content')}`;
const WAYS = [
  ['변수로 받음', MASKED.replace(/ +sensitive = true\n/, '')],
  ['변수를 가려 달라고 표시', MASKED],
  ['비밀 저장소에서 data로 읽음', FROM_VAULT],
  ['쓰고 버리는 값을 적지 않는 칸에', UNSAVED],
];
const withLab = (work) => {
  const lab = startLab('node-pg-tf-secrets');
  let count = 0;
  try { return work(() => lab.desk(`case${count += 1}`)); } finally { lab.stop(); }
};
const applyWith = (desk, code) => {
  desk.write({ 'main.tf': translate(code), 'vault.txt': SECRET });
  desk.init();
  const seen = desk.must('terraform plan -input=false -out=.plan', ENV) + desk.must('terraform apply -input=false .plan', ENV);
  if (desk.read('db.txt') !== SECRET) throw new Error('DB가 비밀번호를 받지 못함');
  return seen;
};
const planText = (desk) => desk.must('terraform show -json .plan', ENV);
export const T1 = () => withLab((open) => WAYS.map(([name, code]) => {
  const desk = open();
  const seen = applyWith(desk, code);
  return [name, has(seen), has(planText(desk)), has(desk.read('terraform.tfstate'))];
}));
export const T2 = () => withLab((open) => {
  const desk = open();
  applyWith(desk, MASKED);
  const plan = planText(desk);
  applyWith(desk, UNSAVED);
  return [
    ['지금 상태', has(desk.read('terraform.tfstate'))],
    ['바로 앞의 상태', has(desk.read('terraform.tfstate.backup'))],
    ['그날 저장한 계획', has(plan)],
  ];
});
// 저장한 계획을 적용할 때 변수를 다시 주지 않으면 멈춘다
export const withoutVariable = () => withLab((open) => {
  const desk = open();
  desk.write({ 'main.tf': translate(UNSAVED) });
  desk.init();
  desk.must('terraform plan -input=false -out=.plan', ENV);
  return desk.sh('terraform apply -input=false .plan');
});
