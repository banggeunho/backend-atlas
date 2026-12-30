// 같은 여섯 상황을 세 가지 답의 모양으로 돌려주고, 받는 프로그램이 하는 일을 센다. 받는 쪽의 코드는 원고의 것이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

// 하루 요청 1,000건 가운데 몇 건인지 정했다. wait는 기다리면 되는 상황이다.
const CASES = [
  { name: '성공', count: 900, status: 201 },
  { name: '재고 없음', count: 40, status: 409 },
  { name: '값이 틀림', count: 30, status: 400 },
  { name: '권한 없음', count: 10, status: 403 },
  { name: '잠깐 바쁨', count: 20, status: 503, wait: true },
];
export const STYLES = {
  '늘 200, 안에 실패를 적음': ({ status }) => (status < 300 ? 201 : 200),
  '실패는 모두 500': ({ status }) => (status < 300 ? 201 : 500),
  '까닭마다 나눔': ({ status }) => status,
};
const { act } = await openChapter('api-contract/09-errors').evaluate('답을 보고 할 일을 정하기', {}, ['act']).catch(() => ({ act: () => '멈춤' }));
export const actions = (style) => CASES.map((one) => [one, act({ status: STYLES[style](one), safe: true })]);
export const T1 = () => Object.keys(STYLES).map((style) => {
  const list = actions(style);
  const sum = (check) => `${list.filter(([one, did]) => check(one, did)).reduce((n, [{ count }]) => n + count, 0)}건`;
  return [style, sum((one, did) => one.status >= 300 && did === '끝'), sum((one, did) => !one.wait && did === '다시'), sum((one, did) => one.wait && did !== '다시')];
});
