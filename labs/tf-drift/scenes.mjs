// 코드와 상태와 실제를 하나씩 어긋나게 하고 계획을 본다. 호스트에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const CODE = openChapter('infra-code/01-drift').codeOf('한도 하나와 알림 규칙 하나');
const RULE = 'real/rule.txt';
const words = (plan) => {
  const changes = Object.entries(changesOf(plan)).map(([address, word]) => `${address.split('.')[1] === 'limit' ? '한도' : '규칙'}: ${word}`);
  return changes.length ? changes.join(', ') : '바꿀 것이 없음';
};
// 자리마다 새로 만들어 앞의 일이 섞이지 않게 한다
const withDesk = (work) => {
  const lab = startLab('node-pg-tf-drift');
  let count = 0;
  const fresh = () => {
    const desk = lab.desk(`shop${count += 1}`);
    desk.write({ 'main.tf': CODE });
    desk.init(); desk.plan(); desk.apply();
    return desk;
  };
  try { return work(fresh); } finally { lab.stop(); }
};

const BREAKS = [
  ['코드에서 한도를 고침', (desk) => desk.write({ 'main.tf': CODE.replace('100번', '200번') })],
  ['코드에서 규칙을 뺌', (desk) => desk.write({ 'main.tf': CODE.replace(/resource "local_file"[^}]*}/, '') })],
  ['실제 규칙을 손으로 고침', (desk) => desk.write({ [RULE]: '모두 허용' })],
  ['실제 규칙을 손으로 지움', (desk) => desk.remove(RULE)],
  ['상태 파일을 잃음', (desk) => desk.remove('terraform.tfstate')],
  ['손으로 지우고, 읽지 않고 계획', (desk) => desk.remove(RULE), '-refresh=false'],
];
export const T1 = () => withDesk((fresh) => BREAKS.map(([name, harm, options]) => {
  const desk = fresh();
  harm(desk);
  return [name, words(desk.plan(options))];
}));

const ANSWERS = [
  ['그대로 적용', (desk) => { desk.plan(); desk.apply(); }],
  ['상태만 실제에 맞춤', (desk) => { desk.plan('-refresh-only'); desk.apply(); }],
  ['코드를 실제에 맞추고 적용', (desk) => { desk.write({ 'main.tf': CODE.replace('사무실만', '모두') }); desk.plan(); desk.apply(); }],
];
export const T2 = () => withDesk((fresh) => ANSWERS.map(([name, answer]) => {
  const desk = fresh();
  desk.write({ [RULE]: '모두 허용' });
  answer(desk);
  return [name, desk.read(RULE), words(desk.plan())];
}));
