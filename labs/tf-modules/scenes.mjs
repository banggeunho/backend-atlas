// 모듈을 고쳤을 때 쓰는 쪽의 계획이 어떻게 되는지 본다. 호스트에서 돌린다. 레지스트리의 버전은 컨테이너 안 Git의 태그로 흉내 낸다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/06-modules');
const MODULE = book.codeOf('모듈: 큐 하나를 만드는 틀');
const CALLER = book.codeOf('운영: 쓰는 버전을 적어 부르기');
const GIT = 'git -c user.name=lab -c user.email=lab@example.com';
const sourceOf = (at, ref) => `git::file:///w/${at}/modules//queue${ref ? `?ref=v${ref}` : ''}`;
const VERSION = /version = "([\d.]+)"/.exec(CALLER)[1];
const callFrom = (source) => CALLER.replace(/source +=.*\n +version +=.*/, `source = "${source}"`);

const withLab = (work) => {
  const lab = startLab('node-pg-tf-modules');
  let count = 0;
  const place = () => {
    const at = `case${count += 1}`;
    const repo = lab.desk(`${at}/modules`);
    repo.must('git config --global safe.directory "*"');
    repo.write({ 'queue/main.tf': MODULE });
    repo.must(`git init -q -b main . && git add queue && ${GIT} commit -qm first && git tag v${VERSION}`);
    const change = (code) => {
      repo.write({ 'queue/main.tf': code });
      repo.must(`${GIT} commit -qam next && git tag v2.0.0`);
    };
    const prod = (pick, tail = '') => {
      const desk = lab.desk(`${at}/prod`);
      desk.write({ 'main.tf': callFrom(pick(at)) + tail });
      desk.init(); desk.plan(); desk.apply();
      return desk;
    };
    return { change, prod };
  };
  try { return work(place); } finally { lab.stop(); }
};
const words = (desk) => {
  const done = desk.sh('terraform plan -input=false -out=.plan');
  if (done.code !== 0) return '오류로 멈춤';
  return Object.values(changesOf(JSON.parse(desk.must('terraform show -json .plan')))).sort().join(', ') || '없음';
};
const RENAMED = MODULE.replace('"${var.name}-queue"', '"shop-${var.name}"');

const SOURCES = [
  ['같은 저장소의 폴더', () => '../modules/queue'],
  ['버전을 적지 않음', (at) => sourceOf(at)],
  ['버전을 적음', (at) => sourceOf(at, VERSION)],
];
// 모듈의 이름 짓는 규칙을 고친 뒤, 이미 받아 둔 PC와 새로 받는 CI에서 운영을 계획한다
export const T1 = () => withLab((place) => SOURCES.map(([name, source]) => {
  const { change, prod } = place();
  const desk = prod(source);
  change(RENAMED);
  const kept = words(desk);
  desk.remove('.terraform/modules');
  desk.init();
  return [name, kept, words(desk)];
}));

const INPUT = (rest) => `\nvariable "team" {\n  type = string\n${rest}}\n`;
const MOVED = '\nmoved {\n  from = terraform_data.queue\n  to   = terraform_data.main\n}\n';
const EDITS = [
  ['기본값이 있는 입력을 더함', MODULE + INPUT('  default = "shop"\n')],
  ['기본값이 없는 입력을 더함', MODULE + INPUT('')],
  ['기본값을 고침', MODULE.replace('default = 4', 'default = 7')],
  ['안의 이름을 고침', MODULE.replaceAll('"queue"', '"main"').replaceAll('terraform_data.queue', 'terraform_data.main')],
  ['안의 이름을 고치고 옮겼다고 적음', MODULE.replaceAll('"queue"', '"main"').replaceAll('terraform_data.queue', 'terraform_data.main') + MOVED],
  ['내보내던 값을 지움', MODULE.replace(/output "name" {[^}]*}/, '')],
];
const READS = '\noutput "queue" {\n  value = module.orders.name\n}\n';
export const T2 = () => withLab((place) => EDITS.map(([name, code]) => {
  const { change, prod } = place();
  const desk = prod((at) => sourceOf(at, VERSION), READS);
  change(code);
  desk.write({ 'main.tf': desk.read('main.tf').replace(`v${VERSION}`, 'v2.0.0') });
  desk.sh('terraform init -input=false');
  return [name, words(desk)];
}));
