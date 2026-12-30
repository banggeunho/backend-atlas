// 같은 자원을 상태 하나, 환경마다, 환경과 층마다 나눠 담고 한 번에 닿는 수를 센다. 호스트에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/05-split-state');
const ENVS = ['dev', 'staging', 'prod'];
const LAYERS = { network: ['vpc', 'subnet', 'route'], data: ['db', 'cache', 'bucket'], app: ['service', 'role', 'alarm', 'queue'] };
const block = (name) => `resource "terraform_data" "${name}" {\n  input = "${name}-1"\n}\n`;
const blocks = (envs, layers) => envs.flatMap((env) => layers.flatMap((layer) => LAYERS[layer].map((name) => block(`${env}_${name}`)))).join('');
const every = Object.keys(LAYERS);
const WAYS = [
  ['상태 하나', { all: blocks(ENVS, every) }, 'all'],
  ['환경마다', Object.fromEntries(ENVS.map((env) => [env, blocks([env], every)])), 'prod'],
  ['환경과 층마다', Object.fromEntries(ENVS.flatMap((env) => every.map((layer) => [`${env}-${layer}`, blocks([env], [layer])]))), 'prod-app'],
];
const withLab = (work) => {
  const lab = startLab('node-pg-tf-split-state');
  let count = 0;
  const made = (folder, files) => {
    const desk = lab.desk(folder);
    desk.write(files);
    desk.init(); desk.plan(); desk.apply();
    return desk;
  };
  try { return work(made, () => `case${count += 1}`); } finally { lab.stop(); }
};
const size = (desk) => desk.state().values.root_module.resources.length;

// 운영의 알림 하나를 고칠 때 함께 읽는 자원과, 그 자리에서 모두 지우라고 했을 때 지울 자원
export const T1 = () => withLab((made, place) => WAYS.map(([name, states, target]) => {
  const desk = made(`${place()}/${target}`, { 'main.tf': states[target] });
  const read = size(desk);
  const gone = Object.values(changesOf(desk.plan('-destroy'))).length;
  return [name, `${Object.keys(states).length}개`, `${read}개`, `${gone}개`];
}));

const UPPER = book.codeOf('위: DB의 주소를 내보내기');
const LOWER = book.codeOf('아래: 내보낸 주소를 읽기');
const words = (desk) => {
  const done = desk.sh('terraform plan -input=false -out=.plan');
  if (done.code !== 0) return '오류로 멈춤';
  const changes = Object.values(changesOf(JSON.parse(desk.must('terraform show -json .plan')))).filter((word) => word !== '읽음');
  return changes.length ? changes.join(', ') : '바꿀 자원이 없음';
};
const EDITS = [
  ['DB의 주소를 바꿈', (code) => code.replace('"db-1', '"db-2')],
  ['내보내는 이름을 고침', (code) => code.replace('output "db_host"', 'output "host"')],
  ['DB와 내보내기를 함께 지움', () => ''],
];
export const T2 = () => withLab((made, place) => EDITS.map(([name, edit]) => {
  const at = place();
  const upper = made(`${at}/data`, { 'main.tf': UPPER });
  const lower = made(`${at}/app`, { 'main.tf': LOWER });
  upper.write({ 'main.tf': edit(UPPER) });
  const above = words(upper);
  upper.apply();
  return [name, above, words(lower)];
}));
// DB의 블록만 지우고 내보내기를 남기면 위에서 멈춘다
export const onlyDb = () => withLab((made, place) => {
  const upper = made(`${place()}/data`, { 'main.tf': UPPER });
  upper.write({ 'main.tf': UPPER.replace(/resource [^}]*}\n/, '') });
  return words(upper);
});
