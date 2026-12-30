// 권한을 어느 역할에 줬는지에 따라 배포가 어디까지 가는지, 신분증의 조건이 누구를 들이는지 센다. AWS를 부르지 않는 계산이다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { like } from '../tf-policy/scenes.mjs';

const book = openChapter('infra-code/11-roles');
const REPO = book.codeOf('저장소를 가리키는 이름');
const EXACT = /"\$\{var\.repo\}(:[^"]+)"/.exec(book.codeOf('배포 역할을 맡을 수 있는 조건'))[1];

const STAGES = [
  ['deploy', ['ecs:RegisterTaskDefinition', 'iam:PassRole', 'ecs:UpdateService']],
  ['launch', ['ecr:BatchGetImage', 'secretsmanager:GetSecretValue']],
  ['app', ['sqs:ReceiveMessage']],
];
const EVERY = STAGES.flatMap(([, actions]) => actions);
const PLACES = [
  ['여섯 가지를 배포 역할에', { deploy: EVERY, launch: [], app: [] }],
  ['여섯 가지를 실행 역할에', { deploy: [], launch: EVERY, app: [] }],
  ['여섯 가지를 앱 역할에', { deploy: [], launch: [], app: EVERY }],
  ['배포 역할과 실행 역할에만', { deploy: STAGES[0][1], launch: [...STAGES[1][1], ...STAGES[2][1]], app: [] }],
  ['부르는 쪽마다 나눠서', Object.fromEntries(STAGES)],
];
const follow = (roles) => STAGES.reduce((seen, [role, actions]) => {
  if (seen.includes('막힘')) return [...seen, '못 감'];
  return [...seen, actions.every((action) => roles[role].includes(action)) ? '됨' : '막힘'];
}, []);
export const T1 = () => PLACES.map(([name, roles]) => [name, ...follow(roles)]);

const [ORG] = REPO.split('/');
const CALLERS = [`${REPO}:environment:prod`, `${REPO}:ref:refs/heads/main`, `${REPO}:pull_request`, `${ORG}/shop-demo@9012:pull_request`];
const RULES = [
  ['회사의 모든 저장소', `${ORG}/*`],
  ['shop으로 시작하는 저장소', `${ORG}/shop*`],
  ['이 저장소의 모든 작업', `${REPO}:*`],
  ['이 저장소의 main 가지', `${REPO}:ref:refs/heads/main`],
  ['이 저장소의 운영 환경', `${REPO}${EXACT}`],
];
export const T2 = () => RULES.map(([name, rule]) => [name, ...CALLERS.map((sub) => (like(rule, sub) ? '들어옴' : '막힘'))]);
