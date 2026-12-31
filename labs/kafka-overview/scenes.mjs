// 주문 하나의 두 메시지를 네 그룹이 저마다 읽는다. Node.js 컨테이너 안에서 돌린다.
import { committedOf, createTopic, kafkaOf, readAll, report, waitUntil } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const topic = 'order-events';
const book = openChapter('kafka/00-overview');
const orders = [{ id: '900001', status: '주문 생성' }, { id: '900001', status: '결제 완료' }];
const got = { stock: [], mail: [], view: [], settlement: [] };

const start = async (groupId, { autoCommit = true, expected = 2 } = {}) => {
  const before = got[groupId].length;
  const consumer = kafkaOf().consumer({ kafkaJS: { groupId, fromBeginning: true, autoCommit } });
  await consumer.connect();
  await consumer.subscribe({ topic });
  await consumer.run({ eachMessage: async ({ message }) => { got[groupId].push(JSON.parse(message.value).status); } });
  await waitUntil(() => got[groupId].length >= before + expected, `${groupId}이 읽음`);
  await consumer.disconnect();
};

await createTopic(topic);
for (const order of orders) {
  const { producer } = await book.evaluate('주문이 바뀔 때마다 보냅니다', { kafka: kafkaOf(), order }, ['producer']);
  await producer.disconnect();
}
await start('stock');
// 메일은 두 통을 보낸 뒤 커밋하지 못하고 꺼졌다가 다시 켜진다.
await start('mail', { autoCommit: false });
await start('mail');
await start('view');
const left = (await readAll(topic)).length;
await start('settlement');
const committed = {};
for (const group of Object.keys(got)) committed[group] = (await committedOf(group, topic))[0];
report({ got, left, committed });
process.exit(0);
