// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ALLOWED, firstAfter, makeMonth, MINUTES, PER_MINUTE, run, TROUBLES } from './month.mjs';

const book = openChapter('observability/10-alarm-choice');
const code = await book.evaluate('예산을 쓰는 속도로 정하기', {}, ['decide', 'ALLOWED']);
const over = (minutes) => (rateOf) => (rateOf(minutes) > 0.01 ? '깨움' : null);

test('표: 규칙마다 깨운 수와 알게 된 때', () => {
  const month = makeMonth();
  const known = ({ at }) => Object.values(TROUBLES).some(({ from, minutes }) => at >= from && at < from + minutes + 60);
  const rows = [over(1), over(5), over(60), code.decide].map((rule) => {
    const alerts = run(month, rule);
    const woken = alerts.filter(({ act }) => act === '깨움');
    const first = Object.values(TROUBLES).map((trouble) => {
      const alert = firstAfter(alerts, trouble);
      return alert ? `${alert.at - trouble.from + 1}분${alert.act === '깨움' ? '' : `, ${alert.act}`}` : '모름';
    });
    return [`${woken.length}번`, `${woken.filter((one) => !known(one)).length}번`, ...first];
  });
  assert.deepEqual(book.experimentRows(0).map(([, ...rest]) => rest), rows);
});

test('표: 사고마다 쓴 예산', () => {
  assert.equal(code.ALLOWED, ALLOWED);
  const budget = MINUTES * PER_MINUTE * ALLOWED;
  assert.equal(budget, 8640);
  const failed = [...Object.values(TROUBLES).map(({ minutes, rate }) => minutes * PER_MINUTE * rate), 40 * PER_MINUTE * 0.1];
  const diagram = book.chapter.sections.flatMap(({ blocks }) => blocks).map(({ figure }) => figure?.diagram).find((one) => one?.label.startsWith('한 달 예산'));
  assert.deepEqual(diagram.rows.map(({ cells }) => cells.map((cell) => cell.text ?? cell)), failed.map((n) => [`${Math.round(n).toLocaleString('en')}건`, `${Math.round((n / budget) * 100)}%`]));
});

test('규칙의 배수는 창마다 쓴 예산의 몫과 맞는다', () => {
  const shares = [[60, 14.4], [360, 6], [4320, 1]].map(([minutes, times]) => Math.round(((minutes * times) / MINUTES) * 100));
  assert.deepEqual(shares, [2, 5, 10]);
});

test('긴 창과 짧은 창이 모두 넘어야 울린다', () => {
  const rate = (values) => (minutes) => values[minutes] ?? 0;
  assert.equal(code.decide(rate({ 60: 0.02, 5: 0.02 })), '깨움');
  assert.equal(code.decide(rate({ 60: 0.02, 5: 0 })), null);
  assert.equal(code.decide(rate({ 60: 0.001, 5: 0.2 })), null);
  assert.equal(code.decide(rate({ 4320: 0.002, 360: 0.002 })), '낮에 봄');
});
