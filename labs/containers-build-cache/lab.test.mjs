import assert from 'node:assert/strict';
import test from 'node:test';
import { newBytes, readSteps, summarize } from './build-log.mjs';

const line = (...vertexes) => JSON.stringify({ vertexes });
const at = (second) => new Date(second * 1000).toISOString();

test('캐시를 쓴 단계와 실행한 단계를 나누고 다시 한 단계의 이름을 낸다', () => {
  const raw = [
    line({ digest: 'i', name: '[internal] load build definition 1/1' }),
    line({ digest: 'f', name: '[1/4] FROM node', cached: true }),
    line({ digest: 'a', name: '[2/4] COPY package.json ./', cached: true, started: at(1), completed: at(1) }),
    line({ digest: 'b', name: '[3/4] RUN npm ci', started: at(1) }),
    line({ digest: 'b', name: '[3/4] RUN npm ci', started: at(1), completed: at(5) }),
    line({ digest: 'c', name: '[4/4] RUN npm run build', started: at(5), completed: at(7) }),
  ].join('\n');
  assert.deepEqual(summarize(readSteps(raw)), {
    total: 3, ran: ['설치', '컴파일'],
  });
});

test('JSON이 아닌 줄은 건너뛴다', () => {
  assert.deepEqual(readSteps('경고\n'), []);
});

test('여러 단계 빌드의 이름도 읽는다', () => {
  const [step] = readSteps(line({ digest: 'x', name: '[build 4/6] RUN npm ci', cached: true }));
  assert.equal(step.cached, true);
});

test('목록 복사와 소스 복사를 구분하고 Dockerfile의 순서로 놓는다', () => {
  const steps = readSteps([
    line({ digest: 'b', name: '[3/3] COPY . .' }),
    line({ digest: 'a', name: '[2/3] COPY package.json package-lock.json ./' }),
  ].join('\n'));
  assert.deepEqual(summarize(steps).ran, ['목록 복사', '소스 복사']);
});

test('앞 이미지에 없던 레이어의 크기만 더한다', () => {
  const before = [{ digest: 'a', size: 10 }, { digest: 'b', size: 5 }];
  const after = [{ digest: 'a', size: 10 }, { digest: 'c', size: 7 }];
  assert.equal(newBytes(before, after), 7);
});
