// 정한 방식으로 처리하는 컨슈머. 처리를 끝낸 번호를 부모(scenes.mjs)에게 알린다.
import { kafkaOf, sleep } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { tell } from '../kafka-common/worker.mjs';

const { topic, how = 'one', cost = 40, stuck, width = 8, partitionsAtOnce = 1 } = JSON.parse(process.argv[2]);
const sendMail = async ({ partition, message }) => {
  const at = `${partition}:${message.offset}`;
  tell('got', at);
  await sleep(at === stuck ? 1e8 : cost);
  tell('done', at);
};
const consumer = kafkaOf().consumer({
  kafkaJS: { groupId: topic, fromBeginning: true, autoCommitInterval: 200, sessionTimeout: 6000, heartbeatInterval: 300 },
  'js.consumer.max.batch.size': 32,
});
await consumer.connect();
await consumer.subscribe({ topic });
const ways = {
  one: () => consumer.run({ partitionsConsumedConcurrently: partitionsAtOnce, eachMessage: sendMail }),
  // 원고의 핸들러를 그대로 쓴다.
  together: () => openChapter('kafka/09-consumer-lag').evaluate('이어서 끝난 곳까지만 표시하는 핸들러', {
    consumer, WIDTH: width, sendMail: (message, partition) => sendMail({ partition, message }),
  }),
};
await ways[how]();
tell('running');
setInterval(() => tell('assigned', consumer.assignment().map(({ partition }) => partition)), 300).unref();
process.on('SIGTERM', async () => { await consumer.disconnect(); process.exit(0); });
