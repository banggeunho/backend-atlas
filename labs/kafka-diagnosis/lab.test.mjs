// 원고의 표와 명령을 그대로 실행해 견준다. 고장 다섯, 운영 그룹에 끼어든 도구, 확정되지 않은 끝을 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('kafka/17-diagnosis');
const SCENES = 'kafka-diagnosis/scenes.mjs';
const labs = [];
const open = async (options) => {
  const lab = await startLab({ name: 'node-kafka-diagnosis', ...options });
  labs.push(lab);
  return lab;
};
const close = (lab) => {
  const killed = lab.oomKilled();
  lab.stop();
  labs.splice(labs.indexOf(lab), 1);
  assert.deepEqual(killed, []);
};
after(() => labs.forEach((lab) => lab.stop()));
const inBin = (lab, command) => lab.inTools(`cd /opt/kafka/bin; PATH=$PATH:.; ${command.replace('localhost:9092', 'b1:9092')}`);

// 커밋한 적이 없으면 null이다. 처음부터 읽는 그룹이라 랙은 0번부터 센다.
const moves = ({ before, after: later }) => later.map((now, p) => {
  const [end, committed] = [now.end - before[p].end, (now.committed ?? 0) - (before[p].committed ?? 0)];
  return { end, committed, lagged: end - committed > 10 };
});
const commitWord = (parts) => {
  const stopped = parts.filter(({ committed }) => committed === 0).length;
  if (stopped === parts.length) return '그대로';
  if (stopped === 1) return '하나만 그대로';
  return parts.every(({ end, committed }) => committed > end * 0.7) ? '함께 나아감' : '느리게 나아감';
};
const laggedWord = (parts) => ['없음', '하나', '둘', '모두'][parts.filter(({ lagged }) => lagged).length];
const toRow = (label, seen) => {
  const parts = moves(seen);
  return [label, parts.every(({ end }) => end === 0) ? '그대로' : '나아감', commitWord(parts), laggedWord(parts), seen.twice > 0 ? '있음' : '없음'];
};

test('표: 고장 다섯은 끝 번호, 커밋, 밀린 파티션, 두 번 처리로 모두 갈린다', async () => {
  const lab = await open({ memory: 200, heap: 100, appMemory: 310, settings: { 'group.min.session.timeout.ms': 1000 } });
  const seen = await lab.run(SCENES, 'five');
  close(lab);
  const names = { none: '발행기가 멈춤', kicked: '그룹에서 빠지기를 되풀이', poison: '읽지 못하는 메시지 하나', uncommitted: '커밋하기 전에 재시작', blocked: '이벤트 루프가 막힘' };
  const rows = Object.entries(names).map(([name, label]) => toRow(label, seen[name]));
  assert.deepEqual(rows, book.experimentRows(0));
  assert.equal(new Set(rows.map((row) => row.slice(1).join())).size, 5);
});

test('표: 운영 그룹의 이름으로 붙인 명령줄 컨슈머는 메시지를 가져간다', async () => {
  const lab = await open({ memory: 200, heap: 100, appMemory: 130, tools: { memory: 175 } });
  const join = async (protocol) => {
    const running = lab.run(SCENES, 'guest', protocol);
    await sleep(7000);
    const said = inBin(lab, `timeout 12 kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic guest-${protocol} --group guest-${protocol} 2>&1 | tail -5; true`);
    return { ...await running, said };
  };
  const next = await join('consumer');
  const classic = await join('classic');
  const row = (label, { least, missing }) => [label, least < 6 ? '파티션을 나눠 받음' : '가입 거절', missing > 0 ? '있음' : '없음'];
  assert.deepEqual([row('새 방식', next), row('옛 방식, 배정 규칙이 다름', classic)], book.experimentRows(1));
  assert.match(classic.said, /InconsistentGroupProtocolException/);
  assert.match(next.said, new RegExp(`Processed a total of ${next.missing} messages`));

  // 원고의 두 명령
  const shown = inBin(lab, book.codeOf('그룹의 위치를 파티션마다 보기').replace('--group stock', '--group guest-classic'));
  assert.match(shown, /CURRENT-OFFSET\s+LOG-END-OFFSET/);
  const before = inBin(lab, 'kafka-consumer-groups.sh --bootstrap-server localhost:9092 --list');
  assert.match(inBin(lab, `${book.codeOf('그룹 없이 그 번호의 메시지 하나만 보기').replace('order-events', 'guest-classic')} 2>&1`), /Offset:5\s+31$/m);
  assert.equal(inBin(lab, 'kafka-consumer-groups.sh --bootstrap-server localhost:9092 --list'), before);
  close(lab);
});

test('도구의 끝 번호는 로그의 끝이 아니라 확정 지점이다', async () => {
  const lab = await open({ brokers: 2, memory: 106, heap: 60, controller: { memory: 86 }, appMemory: 60, tools: { memory: 154 }, settings: { 'replica.lag.time.max.ms': 3000 } });
  const { answered } = await lab.run(SCENES, 'behind');
  const shown = inBin(lab, 'kafka-get-offsets.sh --bootstrap-server localhost:9092 --topic behind');
  close(lab);
  assert.deepEqual(answered, [1, 2, 3]);
  assert.equal(shown.trim(), 'behind:0:1');
});

test('코드: 온 곳과 나이를 남긴다', async () => {
  const { describe } = await book.evaluate('처리할 때마다 온 곳과 나이를 남기기', {}, ['describe']);
  assert.deepEqual(describe({ topic: 'order-events', partition: 1, message: { offset: '5', timestamp: '1000' } }, 4000), { topic: 'order-events', partition: 1, offset: '5', ageMs: 3000 });
});
