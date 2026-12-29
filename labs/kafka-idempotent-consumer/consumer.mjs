// 정한 대책으로 재고를 줄이는 컨슈머. 처리한 뒤 커밋하기 전에 멈출 수 있다.
import { kafkaOf } from '../kafka-common/client.mjs';
import { stopAt, tell } from '../kafka-common/worker.mjs';
import { openStore } from './store.mjs';

const { topic, group, how, stop } = JSON.parse(process.argv[2]);
const { handlers } = await openStore(group);
const consumer = kafkaOf().consumer({ kafkaJS: { groupId: group, fromBeginning: true, autoCommit: false, sessionTimeout: 6000, heartbeatInterval: 300 } });
await consumer.connect();
await consumer.subscribe({ topic });
await consumer.run({
  eachMessage: async (context) => {
    const { partition, message } = context;
    await handlers[how](context);
    if (message.offset === stop) await stopAt('handled');
    await consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
    tell('done', Number(message.offset));
  },
});
