import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  BASE, alarmFires, busyConnections, connections, deployMinutes, draftMinutes, exposedRequests, manualFailures, maxTasks,
  poolFor, rollingExtra, rollingFailures, shiftExtra, shiftFailures, survivors, tasksFor,
} from './plan.mjs';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≠ ${expected}`);

describe('태스크 수', () => {
  test('영역 하나가 멈춰도 넷이 남으려면 여섯', () => {
    assert.equal(tasksFor(BASE), 6);
    assert.deepEqual([4, 5, 6].map((n) => survivors(n, 3)), [2, 3, 4]);
  });
  test('1.5배로 몰리면 아홉', () => assert.equal(tasksFor({ ...BASE, perSecond: 600 }), 9));
  test('두 배면 열둘, 그 1.5배면 열여덟', () =>
    assert.deepEqual([800, 1200].map((perSecond) => tasksFor({ ...BASE, perSecond })), [12, 18]));
});

describe('초안', () => {
  test('이미지 확정 30초를 넣어 7분 40초, 그 가운데 5분 10초가 빠지는 시간', () => near(draftMinutes(BASE, 5, 1 / 6), 7 + 2 / 3));
  test('더 띄우는 양은 43태스크·분', () => near(rollingExtra(BASE, 6, 5 + 1 / 6), 43));
  test('20분 동안 모두 실패하면 24,000건', () => assert.equal(manualFailures(BASE, 20), 24_000));
});

describe('DB 연결', () => {
  test('태스크마다 바쁜 연결은 다섯', () => assert.equal(busyConnections({ perSecond: 100, dbSeconds: 0.05 }), 5));
  test('풀 10개면 평소 60, 배포 120, 가장 몰릴 때 200', () =>
    assert.deepEqual([6, 12, 20].map((tasks) => connections({ tasks, pool: 10 })), [60, 120, 200]));
  test('스무 개로 나누면 7개, 모두 140개', () => {
    assert.equal(poolFor({ limit: 150, tasks: 20 }), 7);
    assert.equal(connections({ tasks: 20, pool: 7 }), 140);
  });
});

describe('배포 방법 네 가지', () => {
  test('나쁜 버전의 실패', () => {
    assert.equal(rollingFailures(BASE, { tasks: 6, batch: 6 }), 6_000);
    assert.equal(rollingFailures(BASE, { tasks: 6, batch: 1 }), 7_200);
    assert.equal(shiftFailures(BASE), 4_800);
    assert.equal(shiftFailures(BASE, BASE.canaryShare), 480);
  });
  test('배포에 걸리는 분', () => {
    assert.equal(deployMinutes(BASE, { method: 'rolling' }), 7.5);
    assert.equal(deployMinutes(BASE, { method: 'rolling', batch: 1 }), 17.5);
    assert.equal(deployMinutes(BASE, { method: 'blueGreen' }), 7.5);
    assert.equal(deployMinutes(BASE, { method: 'canary' }), 17.5);
  });
  test('빠지는 태스크가 자리를 차지하면 하나씩은 20분, 8,400건', () => {
    const waiting = { ...BASE, start: BASE.start + BASE.drain };
    assert.equal(deployMinutes(waiting, { method: 'rolling', batch: 1, cleanup: 0 }), 20);
    assert.equal(rollingFailures(waiting, { tasks: 6, batch: 1 }), 8_400);
  });
  test('더 띄우는 태스크·분', () => {
    assert.equal(rollingExtra(BASE, 6), 15);
    assert.equal(shiftExtra(BASE, 6, 'blueGreen'), 45);
    assert.equal(shiftExtra(BASE, 6, 'canary'), 105);
  });
  test('최대 비율의 내림', () => assert.deepEqual([117, 120, 133, 134].map((p) => maxTasks(6, p)), [7, 7, 7, 8]));
});

describe('하루 열 번', () => {
  const once = BASE.build + deployMinutes(BASE, { method: 'canary' });
  test('빌드까지 21.5분, 열 번에 215분, 둘이면 43분', () => assert.deepEqual([once, once * 10, once * 2], [21.5, 215, 43]));
  test('더 띄우는 양은 하루 17.5태스크·시간, 평소의 12%', () => {
    const extra = (shiftExtra(BASE, 6, 'canary') * 10) / 60;
    assert.equal(extra, 17.5);
    assert.equal(Math.round((extra / (6 * 24)) * 100), 12);
  });
});

describe('조건이 바뀌면', () => {
  test('요청 두 배: 풀 7개면 266개, 150개 안이면 3개', () => {
    assert.equal(connections({ tasks: 38, pool: 7 }), 266);
    assert.equal(poolFor({ limit: 150, tasks: 38 }), 3);
    assert.equal(shiftFailures({ ...BASE, perSecond: 800 }, 0.1), 960);
  });
  test('요청 두 배에서 하나씩 바꾸면 연결은 되지만 실패가 1,000건을 넘는다', () => {
    assert.equal(connections({ tasks: 18 + 1 + 2, pool: 7 }), 147);
    assert.ok(rollingFailures({ ...BASE, perSecond: 800 }, { tasks: 12, batch: 1 }) > 1_000);
  });
  test('40분짜리 일을 보호하면 한 번에 61.5분, 열 번에 615분, 둘이면 123분', () => {
    const once = BASE.build + deployMinutes(BASE, { method: 'canary', cleanup: 40.5 });
    assert.deepEqual([once, once * 10, once * 2], [61.5, 615, 123]);
  });
  test('여덟 개까지만 띄우면 둘씩 바꾸고 8,400건이 실패한다', () =>
    assert.equal(rollingFailures(BASE, { tasks: 6, batch: 2 }), 8_400));
  test('지켜보는 시간을 5분으로 줄이면 하루 12.5태스크·시간', () =>
    assert.equal((shiftExtra({ ...BASE, canaryBake: 5 }, 6, 'canary') * 10) / 60, 12.5));
});

describe('끝나지 않던 조건', () => {
  test('경보 기준을 넘지 못하면 계산하지 않고 null', () => {
    const quiet = { ...BASE, failRate: 0.02 };
    assert.equal(alarmFires(quiet), false);
    assert.equal(rollingFailures(quiet, { tasks: 6, batch: 1 }), null);
    assert.equal(shiftFailures(quiet, 0.1), null);
  });
  test('영역이 하나면 답이 없다', () => assert.equal(tasksFor({ ...BASE, zones: 1 }), null));
  test('하나도 바꾸지 않는 배포는 거절한다', () =>
    [0, -1, 0.5].forEach((batch) => assert.throws(() => rollingFailures(BASE, { tasks: 6, batch }), RangeError)));
});

// 아래부터는 원고의 숫자가 위의 계산과 같은지 본다. 원고만 고쳐도 실패해야 한다.
const chapter = JSON.parse(readFileSync(new URL('../../content/containers/11-design-practice.json', import.meta.url)));

const strings = (value, key = '') => {
  if (key === 'sources' || key === 'url') return [];
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => strings(v, k));
};
const blocksOf = (section) => section.blocks.flatMap((block) => (block.card ? [block, block.card] : [block]));
const blocks = chapter.sections.flatMap(blocksOf);
const figure = (label) => blocks.map((b) => b.figure?.diagram).find((d) => d?.label === label);
const cellText = (cell) => cell.text ?? cell;
const tableOf = (label) => figure(label).rows.map((row) => [row.label, ...row.cells.map(cellText)]);
const barsOf = (rows) => rows.map((row) => [row.label, row.value, row.display]);

const n = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 1 });
const count = (value) => `${n(value)}건`;
const minutes = (value) => `${n(value)}분`;
const taskMinutes = (value) => `${n(value)}태스크·분`;
const percent = (value) => `${(value * 100).toFixed(1)}%`;

const all = { tasks: 6, batch: 6 };
const single = { tasks: 6, batch: 1 };
const double = (perSecond, share = BASE.canaryShare) => shiftFailures({ ...BASE, perSecond }, share);
const canaryOnce = BASE.build + deployMinutes(BASE, { method: 'canary' });
const longOnce = BASE.build + deployMinutes(BASE, { method: 'canary', cleanup: 40.5 });
const dailyHours = (method, p = BASE) => (shiftExtra(p, 6, method) * 10) / 60;

describe('원고의 표', () => {
  test('네 방법의 비교', () => {
    const { output } = blocks.find((b) => b.experiment).experiment;
    const row = (name, deploy, extra, failed) => [name, minutes(deploy), taskMinutes(extra), count(failed)];
    assert.deepEqual(output.split('\n').slice(1).map((line) => line.split('\t')), [
      row('롤링, 한꺼번에', deployMinutes(BASE, { method: 'rolling' }), rollingExtra(BASE, 6), rollingFailures(BASE, all)),
      row('롤링, 하나씩', deployMinutes(BASE, { method: 'rolling', batch: 1 }), rollingExtra(BASE, 6), rollingFailures(BASE, single)),
      row('블루/그린', deployMinutes(BASE, { method: 'blueGreen' }), shiftExtra(BASE, 6, 'blueGreen'), shiftFailures(BASE)),
      row('카나리 10%', deployMinutes(BASE, { method: 'canary' }), shiftExtra(BASE, 6, 'canary'), shiftFailures(BASE, 0.1)),
    ]);
  });

  test('실패 비율과 경보 기준에 따른 순위', () => {
    const label = '실패 비율과 경보 기준에 따른 네 방법의 실패 건수';
    const conditions = [[0.05, 0.02], [0.05, 0.016], [0.1, 0.02]].map(([failRate, alarmRate]) => ({ ...BASE, failRate, alarmRate }));
    const row = (name, failures) => [name, ...conditions.map((p) => count(failures(p)))];
    assert.deepEqual(figure(label).columns, conditions.map((p) => `${n(p.failRate * 100)}%, ${n(p.alarmRate * 100)}%`));
    assert.deepEqual(tableOf(label), [
      row('한꺼번에', (p) => rollingFailures(p, all)), row('하나씩', (p) => rollingFailures(p, single)),
      row('블루/그린', (p) => shiftFailures(p)), row('카나리', (p) => shiftFailures(p, 0.1)),
    ]);
    assert.equal(alarmFires({ ...BASE, failRate: 0.015 }), false);
  });

  test('카나리가 지켜 주는 범위', () => {
    const shown = (value) => (value === null ? '울리지 않음' : count(value));
    const row = (label, failRate) =>
      [label, ...[400, 600].map((perSecond) => shown(shiftFailures({ ...BASE, failRate, perSecond }, 0.1)))];
    assert.deepEqual(tableOf('새 버전의 실패 비율과 요청 수에 따른 카나리의 실패 건수'),
      [row('2% 이하', 0.02), row('5%', 0.05), row('10%', 0.1), row('모두 실패', 1)]);
  });

  test('고장마다 먼저 잡는 곳과 드러나는 단계의 건수', () => {
    const everything = shiftFailures({ ...BASE, failRate: 1 }, 0.1);
    const early = tableOf('고장의 모양과 먼저 잡을 수 있는 곳').map((row) => row[2]);
    const late = tableOf('문제의 종류에 따라 드러나는 단계와 실패').map((row) => row[2]);
    assert.deepEqual(early.slice(1), [count(everything), count(shiftFailures(BASE, 0.1))]);
    assert.deepEqual(late.slice(0, 2), [count(shiftFailures(BASE, 0.1)), `${count(shiftFailures(BASE))}까지`]);
  });

  test('조건이 바뀌었을 때', () => {
    const blocked = tableOf('바뀐 조건과 먼저 막히는 곳과 선택').map((row) => row[1]);
    assert.deepEqual([blocked[0], blocked[1], blocked[3]], [
      `연결 ${connections({ tasks: 38, pool: 7 })}개, 실패 ${count(double(1200))}`,
      `길면 배포 ${minutes(longOnce)}`,
      `실패 ${count(rollingFailures(BASE, single))}`,
    ]);
  });

  test('영역 하나가 멈춘 뒤 남는 태스크', () => {
    const rows = tableOf('전체 태스크 수와 영역 하나가 멈춘 뒤 남는 수');
    assert.deepEqual(rows.map((row) => [row[0], row[2]]), [4, 5, 6].map((k) => [`${k}개`, `${survivors(k, 3)}개`]));
  });
});

describe('원고의 막대그림', () => {
  test('DB 연결', () => {
    const row = (label, tasks, pool) => [`${label}: ${tasks}개`, tasks * pool, `${tasks * pool}개`];
    const rows = (pool) => [row('평소', 6, pool), row('평소의 배포', 12, pool), row('몰릴 때의 배포', 20, pool), ['쓸 수 있는 연결', 150, '150개']];
    const { states } = figure('풀 크기와 태스크 수에 따라 필요한 DB 연결');
    assert.deepEqual(states.map((s) => barsOf(s.rows)), [rows(10), rows(7)]);
  });
  test('카나리 배포 한 번의 합은 21.5분', () => {
    const rows = figure('병합한 뒤부터 카나리 배포가 끝날 때까지의 단계').rows;
    assert.deepEqual(rows.map((row) => row.display), ['4분', '2분', '10분', '5분', '30초']);
    assert.equal(BASE.build + BASE.start + BASE.canaryBake + BASE.bake + BASE.drain, canaryOnce);
  });
  test('셋이 한꺼번에 병합했을 때', () => {
    const rows = figure('세 변경이 한꺼번에 왔을 때 배포가 끝나는 시각').rows;
    assert.deepEqual(rows.map((row) => row.display), [canaryOnce, canaryOnce * 2, canaryOnce * 2].map(minutes));
  });
});

const prose = strings(chapter).join('\n');
const has = (...phrases) => phrases.forEach((phrase) => assert.ok(prose.includes(phrase), `원고에 없음: ${phrase}`));

describe('원고의 문장', () => {
  test('견딜 수 있는 시간과 사람이 되돌릴 때', () => {
    has(`5%, **${count(manualFailures(BASE, 1))}**씩`, `20분이면 ${count(manualFailures(BASE, 20))}`);
    has(`곧 **${(1000 / manualFailures(BASE, 1)) * 60}초**`);
  });
  test('바쁜 연결', () => {
    const at = (perSecond, dbSeconds) => n(busyConnections({ perSecond, dbSeconds }));
    has(`= **${at(100, 0.05)}개**가 바쁩니다`, `130건까지 받아도 ${at(130, 0.05)}개`, `평균 ${at(100, 0.07)}개가 바빠`);
    has(`평소에도 ${at(800 / 12, 0.05)}개, 영역 하나가 멈추면 ${at(800 / survivors(12, 3), 0.05)}개`);
  });
  test('하나씩 바꿀 때의 비율과 시간', () => {
    const share = (k) => percent((BASE.failRate * k) / 6);
    has(`5% ÷ 6 = ${share(1)}, 둘일 때도 ${share(2)}`, `셋이 되고서야** ${share(3)}`);
    has(`새것 1개  2분  ${share(1)}`, `새것 2개  2분  ${share(2)}`, `새것 3개  2분  ${share(3)}`);
    has(`36 ÷ 6 = ${rollingFailures(BASE, single) / manualFailures(BASE, 1)}분`, `36태스크·분`);
    has(`6분 × 1,200건 = ${count(rollingFailures(BASE, single))}`);
  });
  test('개수 × 시간을 더하면 36', () => {
    const { source } = blocks.find((b) => b.code?.title.startsWith('하나씩 바꾸는')).code;
    const lines = [...source.matchAll(/새것 (\d)개  (\d)분/g)].map(([, tasks, time]) => tasks * time);
    assert.equal(lines.reduce((a, b) => a + b), 36);
  });
  test('카나리가 지키는 비율', () => {
    const limit = (perSecond) => (1000 / exposedRequests({ ...BASE, perSecond }, 0.1)) * 100;
    assert.equal(Math.floor(limit(400)), 10);
    has(`= ${count(exposedRequests(BASE, 0.1))}`, '**약 10%까지**', `약 ${limit(600).toFixed(1)}%까지로`);
    has(`1분에 ${count(400 * 60 * 0.019)}씩`, `1분에 ${count(2400)}이 실패하니 ${1000 / (2400 / 60)}초 안에`);
    has(`400건일 때 ${count(shiftFailures({ ...BASE, failRate: 1 }, 0.01))}`, `1분에 ${count(240)}만`);
  });
  test('하루 열 번과 더 띄우는 값', () => {
    has(`열 번이면 ${minutes(canaryOnce * 10)}`, `600분의 ${Math.round((canaryOnce * 1000) / 600)}%`, `**${minutes(canaryOnce * 2)}**이라`);
    has(`= ${taskMinutes(shiftExtra(BASE, 6, 'canary'))}, 열 번이면 **${n(dailyHours('canary'))}태스크·시간**`);
    const rolling = (rollingExtra(BASE, 6) * 10) / 60;
    has(`하루 ${n(rolling)}태스크·시간`, `**${n(dailyHours('canary') - rolling)}태스크·시간**`);
    has(`하루 17.5에서 ${n(dailyHours('canary', { ...BASE, canaryBake: 5 }))}태스크·시간`);
  });
  test('요청이 두 배일 때', () => {
    has(`800건일 때 ${count(double(800))}, 1,200건으로 몰리면 **${count(double(1200))}**`, `몰릴 때 ${count(double(1200, 0.05))}`);
    has(`18 + 18 + 2 = 38개`, `연결이 ${connections({ tasks: 38, pool: 7 })}개`, `= 21개, 연결 ${connections({ tasks: 21, pool: 7 })}개`);
  });
  test('긴 일과 둘씩 바꾸기', () => {
    has(`빌드까지 ${minutes(longOnce)}`, `변경은 ${minutes(longOnce * 2)}`, `${minutes(longOnce * 10)}입니다`);
    has(`하나씩이면 ${count(rollingFailures(BASE, single))}, 둘씩이면 ${count(rollingFailures(BASE, { tasks: 6, batch: 2 }))}`);
    has('최대 비율은 134%');
  });
  test('연습 둘째의 연결', () => {
    const { conditions, judge } = chapter.practice.cases[1];
    assert.ok(conditions.some((c) => c.includes(`태스크는 20개, 풀은 8개라 ${connections({ tasks: 20, pool: 8 })}개`)));
    assert.ok(judge.pool.why.includes(`20 × 5 = ${connections({ tasks: 20, pool: 5 })}개`));
    assert.ok(judge.canary.why.includes(`${connections({ tasks: 20, pool: 8 }) - 120}개 모자랍니다`));
  });
});

const codeOf = (title) => blocks.find((b) => b.code?.title.startsWith(title)).code.source;
const everyLine = (source, lines) => lines.forEach((line) => assert.ok(source.includes(line), `조각에 없음: ${line}`));

describe('원고의 가정과 계산식', () => {
  test('계산에 쓸 값이 BASE와 같다', () => everyLine(codeOf('계산에 쓸 값'), [
    `1초 ${BASE.perTask}건 (시험에서 130건)`, '요청 하나에 0.05초', `띄워서 정상까지  ${BASE.start}분`,
    `태그로 이미지를 확정  ${BASE.resolve * 60}초`, '가장 긴 요청  10초', '끝나기까지  10초', '몫  150개',
    `요청의 ${BASE.failRate * 100}%가 실패`, `울릴 때까지      ${BASE.alarm}분`, `되돌리기    ${BASE.shift}분`,
    '되돌리기    20분', `빌드  ${BASE.build}분`,
  ]));
  test('나쁜 버전의 계산 조각', () => {
    const perMinute = manualFailures(BASE, 1);
    everyLine(codeOf('나쁜 버전이 실패시키는'), [
      `1분에 실패: ${BASE.perSecond} × 60 × ${BASE.failRate * 100}% = ${count(perMinute)}`,
      `경보 ${BASE.alarm}분 + 다시 띄움 ${BASE.start}분 = 5분`, `5 × ${n(perMinute)} = ${count(rollingFailures(BASE, all))}`,
      `경보 ${BASE.alarm}분 + 비율 ${BASE.shift}분 = 4분`, `4 × ${n(perMinute)} = ${count(shiftFailures(BASE))}`,
      `${n(shiftFailures(BASE))} × 10% = ${count(shiftFailures(BASE, 0.1))}`,
    ]);
  });
  test('하나씩 바꿀 때 경보가 울리는 3분', () => everyLine(codeOf('하나씩 바꾸는'), ['새것 4개  3분  1분 뒤 경보, 하나 교체 2분']));
  test('초안과 고친 배포의 시간', () => {
    const { states } = figure('배포 한 번을 이루는 시간');
    assert.deepEqual(states.map((s) => s.rows.map((row) => row.display)), [['30초', '2분', '5분 10초'], ['없음', '2분', '30초']]);
    has('모두 **7분 40초**', '2분 30초입니다');
  });
  test('태스크 수와 풀', () => {
    has(`6 − 2 = ${survivors(6, 3)}개`, `9 − 3 = ${survivors(9, 3)}개`, '6 × 10 = 60개', '12 × 10 = 120개', '늘었다고 넉넉히 보면 18개', '200개가 필요해 50개가 모자');
    has(`150 ÷ 20 = 7.5를 내림해 **${poolFor({ limit: 150, tasks: 20 })}개**`, `맞추려면 풀이 ${poolFor({ limit: 150, tasks: 38 })}개`);
    has(`태스크는 ${tasksFor({ ...BASE, perSecond: 800 })}개, 1.5배로 몰리면 ${tasksFor({ ...BASE, perSecond: 1200 })}개`, `연결 ${connections({ tasks: 12, pool: 7 })}개까지`);
  });
  test('경보 기준과 뒤집히는 자리', () => {
    has('**실패 5%와 경보 기준 2%가 만든 것**', '실패가 6%를 넘거나 기준이 1.6%면', '평소의 하루 6 × 24 = 144태스크·시간에서 12%가');
    assert.ok(rollingFailures({ ...BASE, failRate: 0.061 }, single) < rollingFailures({ ...BASE, failRate: 0.061 }, all));
    assert.ok(rollingFailures({ ...BASE, failRate: 0.061 }, single) < shiftFailures({ ...BASE, failRate: 0.061 }));
  });
  test('CloudFormation 조각의 비율과 시간', () => everyLine(codeOf('고른 배포 설정'), [
    `CanaryPercent: ${BASE.canaryShare * 100}\n`, `CanaryBakeTimeInMinutes: ${BASE.canaryBake}\n`, `  BakeTimeInMinutes: ${BASE.bake}\n`,
    `DesiredCount: ${tasksFor(BASE)}\n`, `HealthCheckGracePeriodSeconds: ${BASE.start * 60}\n`,
  ]));
});

// 같은 값이 여러 번 나오므로 한 군데만 고쳐도 걸리게, 단위가 붙은 모든 숫자를 정해 둔 값과 견준다.
const KNOWN = {
  건: [0, 100, 130, 240, 400, 456, 480, 500, 600, 720, 800, 960, 1000, 1200, 1440, 2400, 4200, 4800, 5000, 6000, 7200, 8400, 9600, 12000, 14400, 24000],
  '태스크·분': [1, 15, 36, 45, 105],
  '태스크·시간': [2.5, 12.5, 15, 17.5, 144],
  분: [1, 2, 3, 4, 5, 6, 7, 7.5, 8, 10, 17.5, 20, 21.5, 30, 40, 43, 50, 61.5, 123, 215, 600, 615],
};
test('단위가 붙은 숫자는 모두 가정이나 계산에서 나온 값', () => {
  const found = [...prose.matchAll(/([\d,.]*\d)(태스크·분|태스크·시간|건|분)/g)];
  const strange = found.filter(([, value, unit]) => !KNOWN[unit].includes(Number(value.replaceAll(',', ''))));
  assert.deepEqual(strange.map(([token]) => token), []);
});
