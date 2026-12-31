// 메시지마다 직접 커밋하는 kafkajs 컨슈머. 받은 번호와 커밋한 위치를 부모(scenes.mjs)에게 알린다.
import { kafkaOf, outcome } from '../kafka-common/client.mjs';
import { tell } from '../kafka-common/worker.mjs';

const topic = process.argv[2];
const consumer = kafkaOf('kafkajs').consumer({ groupId: 'stock' });
await consumer.connect();
await consumer.subscribe({ topic, fromBeginning: true });
await consumer.run({ autoCommit: false, eachMessage: async ({ partition, message }) => {
  tell('got', Number(message.offset));
  const next = Number(message.offset) + 1;
  const result = await outcome(consumer.commitOffsets([{ topic, partition, offset: String(next) }]));
  if (result.ok) return tell('committed', next);
  tell('failed', result.message);
  throw new Error(result.message);
} });
