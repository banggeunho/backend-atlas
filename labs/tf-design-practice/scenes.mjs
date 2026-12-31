// 설계에 실수를 심어 물음에 걸리는지 보고, 새 환경을 더하는 방법마다 기존 운영이 다치는지 진짜 Terraform으로 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/15-design-practice');
export const { design } = await book.evaluate('일본 환경의 설계를 적은 것', {}, ['design']);
export const { missed } = await book.evaluate('설계에 여섯 가지를 묻기', {}, ['missed']);

const MISTAKES = [
  ['없음', {}],
  ['복사한 상태의 위치를 그대로 둠', { state: 'prod-kr/orders' }],
  ['모듈을 1.4 이상으로 적음', { module: '>= 1.4' }],
  ['적용할 때 계획을 새로 세움', { apply: '적용할 때 새로 세운 계획' }],
  ['저장소의 모든 작업이 역할을 맡음', { trust: '*' }],
  ['앱이 모든 orders 큐를 읽음', { queues: ['orders-*'] }],
  ['비밀번호를 변수로 받음', { password: '변수로 받음' }],
];
export const T1 = () => MISTAKES.map(([name, change]) => [name, missed({ ...design, ...change }).join(', ') || '없음']);

const environment = (country) => `resource "terraform_data" "queue" {
  input = "orders"
  triggers_replace = "orders-${country}"
}
resource "terraform_data" "log" {
  input = "log"
  triggers_replace = "log-${country}"
}
`;
const each = (countries) => ['queue', 'log'].map((kind) => `resource "terraform_data" "${kind}" {
  for_each = toset(${JSON.stringify(countries)})
  input = "${kind}"
  triggers_replace = "${kind}-\${each.key}"
}
`).join('');
const words = (changes) => {
  const list = Object.values(changes);
  return [...new Set(list)].map((word) => `${word} ${list.filter((item) => item === word).length}`).join(', ') || '없음';
};
const WAYS = [
  ['상태를 따로 둔 폴더', environment('kr'), environment('jp'), true],
  ['상태까지 복사하고 이름만 바꿈', environment('kr'), environment('jp'), false],
  ['한 상태에 나라를 하나 더함', each(['kr']), each(['kr', 'jp']), false],
];
export const T2 = () => {
  const lab = startLab('node-pg-tf-design');
  try {
    const rows = WAYS.map(([name, before, after, apart], index) => {
      const korea = lab.desk(`case${index}/kr`);
      korea.write({ 'main.tf': before });
      korea.init(); korea.plan(); korea.apply();
      const japan = apart ? lab.desk(`case${index}/jp`) : korea;
      japan.write({ 'main.tf': after });
      japan.init();
      const changes = changesOf(japan.plan());
      const hurt = !apart && Object.entries(changes).some(([address, word]) => address.startsWith('terraform_data.queue') && !address.includes('jp') && word !== '그대로');
      japan.apply();
      return { row: [name, words(changes), hurt ? '지워짐' : '그대로'], again: words(changesOf(japan.plan())) };
    });
    return [...rows.map(({ row }) => row), ['따로 둔 폴더를 적용한 뒤 다시', rows[0].again, '그대로']];
  } finally { lab.stop(); }
};
