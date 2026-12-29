// 메시지의 모양을 바꿔 가며 옛 코드와 새 코드로 읽는다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { committedOf, createTopic, kafkaOf, readAll, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const WON = 10_000;
const numberOf = (amount) => {
  if (typeof amount !== 'number') throw new TypeError('금액이 숫자가 아님');
  return amount;
};
const readOld = ({ amount }) => numberOf(amount);
// 바꾸는 방법마다 새 서비스가 보내는 모양과, 그 모양만 아는 새 정산 코드
const VARIANTS = {
  add: { sent: { amount: WON, currency: 'KRW' }, read: ({ amount, currency = 'KRW' }) => { if (currency !== 'KRW') throw new Error('모르는 통화'); return numberOf(amount); } },
  object: { sent: { amount: { value: WON, currency: 'KRW' } }, read: ({ amount }) => numberOf(amount.value) },
  unit: { sent: { amount: WON * 100 }, read: ({ amount }) => numberOf(amount) / 100 },
};
const OLD = { amount: WON };
const send = async (topic, orders) => {
  const producer = kafkaOf().producer({ kafkaJS: { idempotent: true } });
  await producer.connect();
  await producer.send({ topic, messages: orders.map((order) => ({ value: JSON.stringify(order) })) });
  await producer.disconnect();
};
const resultOf = (read, order) => {
  try {
    return { 1: '맞게 계산', 100: '100배로 계산', 0.01: '100분의 1로 계산' }[read(order) / WON];
  } catch {
    return '실패';
  }
};
// 정산 그룹을 정한 때까지 돌리고 어디까지 처리했는지 본다.
const settle = async (topic, group, read, isEnough) => {
  const [done, failed] = [[], new Set()];
  const handle = ({ message: { offset, value } }) => {
    try {
      read(JSON.parse(value));
      done.push(Number(offset));
    } catch (error) {
      failed.add(Number(offset));
      throw error;
    }
  };
  const consumer = kafkaOf().consumer({ kafkaJS: { groupId: group, fromBeginning: true, autoCommitInterval: 200 } });
  await consumer.connect();
  await consumer.subscribe({ topic });
  await consumer.run({ eachMessage: async (context) => handle(context) });
  await waitUntil(() => isEnough({ done, failed }), '정한 때까지 처리함');
  await sleep(500);
  await consumer.disconnect();
  return { done, failed: [...failed], committed: (await committedOf(group, topic))[0] };
};

const scenes = {
  matrix: async () => {
    const seen = {};
    for (const [name, { sent, read }] of Object.entries(VARIANTS)) {
      const topic = `matrix-${name}`;
      await createTopic(topic);
      await send(topic, [sent, OLD]);
      const [fresh, old] = (await readAll(topic)).map(({ value }) => JSON.parse(value));
      seen[name] = [resultOf(readOld, fresh), resultOf(read, old)];
    }
    return { ...seen, dollars: readOld({ amount: 100, currency: 'USD' }) };
  },
  // 객체를 한 건 보낸 뒤 보내는 쪽을 되돌린다. 읽는 쪽은 옛 코드 그대로였다가, 두 모양을 읽는 코드로 바뀐다.
  rollback: async () => {
    const topic = 'rollback';
    await createTopic(topic);
    await send(topic, [OLD, VARIANTS.object.sent]);
    await send(topic, [OLD, OLD]);
    const stuck = await settle(topic, 'settle', readOld, ({ failed }) => failed.size > 0);
    const { readAmount } = await openChapter('kafka/14-event-schema').evaluate('남아 있을 수 있는 모양을 모두 읽기', {}, ['readAmount']);
    const both = await settle(topic, 'settle', (order) => readAmount(order).value, ({ done }) => done.length === 3);
    const shapes = [OLD, VARIANTS.object.sent, VARIANTS.add.sent].map(readAmount);
    const invalid = [null, [], {}, '10000', { value: '10000', currency: 'KRW' }, { value: WON, currency: '???' }];
    const refused = invalid.filter((amount) => resultOf((order) => readAmount(order).value, { amount }) === '실패').length;
    return { stuck, both, shapes, refused: refused / invalid.length };
  },
  // 옛 필드를 뺀 뒤, 읽는 쪽에서도 옛 필드를 지우고 처음부터 다시 읽는다.
  narrow: async () => {
    const topic = 'narrow';
    await createTopic(topic);
    const [before, both, after] = [{ amount: WON }, { amount: WON, amountWon: WON }, { amountWon: WON }];
    await send(topic, [before, both, after]);
    const orders = (await readAll(topic)).map(({ value }) => JSON.parse(value));
    return { onlyNew: orders.map((order) => resultOf(({ amountWon }) => numberOf(amountWon), order)), fallback: orders.map((order) => resultOf(({ amountWon, amount }) => numberOf(amountWon ?? amount), order)) };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
