// 고장 여섯 가지를 진짜 Terraform에서 내고, 원고의 코드로 오류의 글을 읽는다. 거부의 글은 공식 문서의 모양을 본떠 지었다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/14-diagnosis');
export const { causeOf } = await book.evaluate('오류의 글에서 까닭을 찾기', {}, ['causeOf']);
export const { readDenial } = await book.evaluate('거부된 글에서 세 가지를 뽑기', {}, ['readDenial']);

const QUEUE = 'resource "terraform_data" "queue" {\n  input = 4\n  triggers_replace = "orders"\n}\n';
const GUARDED = QUEUE.replace('}\n', '  lifecycle {\n    prevent_destroy = true\n  }\n}\n');
const SLOW = 'resource "terraform_data" "slow" {\n  provisioner "local-exec" {\n    command = "touch started; sleep 6"\n  }\n}\n';
const FILE = 'resource "local_file" "policy" {\n  filename = "policy/orders.json"\n  content = "{}"\n}\n';
const start = (desk, code) => { desk.write({ 'main.tf': code }); desk.init(); desk.plan(); desk.apply(); };
const PLAN = 'terraform plan -input=false -out=.plan';
const APPLY = 'terraform apply -input=false .plan';

const FAULTS = [
  ['프로바이더를 받지 않음', (desk) => desk.write({ 'main.tf': FILE })],
  ['다른 사람이 적용 중', (desk) => {
    desk.write({ 'main.tf': SLOW });
    desk.init(); desk.plan();
    desk.sh('terraform apply -input=false .plan > other.txt 2>&1 & until [ -e started ]; do sleep 0.1; done');
  }],
  ['없는 자원의 이름을 적음', (desk) => { start(desk, QUEUE); desk.write({ 'main.tf': `${QUEUE}output "q" {\n  value = terraform_data.orders.id\n}\n` }); }],
  ['지우지 말라고 한 큐의 이름을 고침', (desk) => { start(desk, GUARDED); desk.write({ 'main.tf': GUARDED.replace('"orders"', '"shop-orders"') }); }],
  ['승인한 뒤 다른 사람이 적용함', (desk) => {
    start(desk, QUEUE);
    desk.write({ 'main.tf': QUEUE.replace('4', '14') });
    desk.plan(); desk.must('cp .plan .seen'); desk.apply();
    return ['적용', 'terraform apply -input=false .seen'];
  }],
  ['만들 자리에 같은 이름이 있음', (desk) => { desk.write({ 'main.tf': FILE, policy: '' }); desk.init(); }],
];
const firstFailure = (desk, commands) => {
  for (const [stage, command] of commands) {
    const done = desk.sh(command);
    if (done.code !== 0) return [stage, causeOf(done.err)];
  }
  return ['멈추지 않음', ''];
};
export const T1 = () => {
  const lab = startLab('node-pg-tf-diagnosis');
  try {
    return FAULTS.map(([name, breakIt], index) => {
      const desk = lab.desk(`case${index}`);
      const only = breakIt(desk);
      return [name, ...firstFailure(desk, only ? [only] : [['계획', PLAN], ['적용', APPLY]])];
    });
  } finally { lab.stop(); }
};

const denial = (role, action, resource, why) => `User: arn:aws:sts::123456789012:assumed-role/${role}/session is not authorized to perform: ${action} on resource: ${resource}${why ? ` ${why}` : ''}`;
const NONE = 'because no identity-based policy allows the action';
const DENIALS = [
  ['태스크 정의를 등록할 때', denial('shop-deploy', 'iam:PassRole', 'arn:aws:iam::123456789012:role/app-orders', NONE)],
  ['계획을 세울 때', denial('shop-deploy', 's3:GetObject', 'arn:aws:s3:::shop-tfstate/prod/orders.tfstate', NONE)],
  ['컨테이너를 띄울 때', denial('orders-launch', 'secretsmanager:GetSecretValue', 'arn:aws:secretsmanager:ap-northeast-2:123456789012:secret:db', NONE)],
  ['주문을 보낼 때', denial('app-orders', 'sqs:SendMessage', 'arn:aws:sqs:ap-northeast-2:123456789012:orders', 'with an explicit deny in a resource-based policy')],
  ['파일을 올릴 때', denial('app-orders', 's3:PutObject', 'arn:aws:s3:::partner-inbox/a.csv', '')],
];
export const T2 = () => DENIALS.map(([name, text]) => {
  const { who, action, why } = readDenial(text);
  return [name, who, action, why];
});
