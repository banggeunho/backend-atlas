// 메시지 하나를 보내다 정한 자리에서 스스로 끝나는 프로듀서: sender.mjs <토픽> <기다림>
import { kafkaOf } from '../kafka-common/client.mjs';

const [topic, waits] = process.argv.slice(2);
const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
await producer.connect();
const sent = producer.send({ topic, messages: [{ key: '900001', value: '결제완료' }] });
if (waits === 'await') await sent;
process.exit(0);
