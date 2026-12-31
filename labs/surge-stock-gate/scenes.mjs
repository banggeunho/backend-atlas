// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 스크립트는 원고에서 읽는다.
import { connect, report } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('traffic/09-stock-gate');
const client = await connect();
await client.flushAll();
const keys = ['stock:{e9}', 'passed:{e9}'];
const script = (title) => (order, attempt = '첫째') => client.eval(book.codeOf(title), { keys, arguments: [order, attempt] });
const [enter, giveBack] = ['문을 지나가기(Lua)', '안 팔린 자리를 돌려주기(Lua)'].map(script);
const state = async () => ({ left: await client.get(keys[0]), passed: await client.hLen(keys[1]) });

const SCENES = {
  together: async () => {
    await client.set(keys[0], 100);
    const answers = await Promise.all(Array.from({ length: 1000 }, (_, i) => enter(`주문${i % 500}`)));
    return { yes: answers.filter((one) => one === 1).length, no: answers.filter((one) => one === 0).length, ...(await state()) };
  },
  missing: async () => ({ enter: await enter('가'), back: await giveBack('가'), ...(await state()) }),
  back: async () => {
    await client.set(keys[0], 1);
    const steps = [await enter('가'), await enter('나'), await giveBack('나'), await giveBack('가'), await giveBack('가'), await enter('나')];
    return { steps, ...(await state()) };
  },
  lateBack: async () => {
    await client.set(keys[0], 1);
    const steps = [await enter('가'), await giveBack('가'), await enter('가', '둘째'), await giveBack('가'), await giveBack('가', '둘째')];
    return { steps, ...(await state()) };
  },
  backAfterLoss: async () => {
    await client.set(keys[0], 1);
    await enter('가');
    await client.del(keys[0]);
    return { back: await giveBack('가'), ...(await state()) };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
