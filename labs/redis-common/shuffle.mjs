// 여러 요청의 명령과 응답을 하나씩 무작위 순서로 흘린다. 한 걸음에 한 가지만 일어난다.
import net from 'node:net';
import { setImmediate as tick } from 'node:timers/promises';

const createRandom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
};

export const createShuffle = (seed) => {
  const random = createRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const [parked, lanes] = [[], []];

  // 차례를 받을 때까지 멈춘다.
  const turn = () => new Promise((resolve) => { parked.push(resolve); });

  // 캐시 서버의 응답과 알림을 도착한 조각 그대로 쌓아 두었다가 하나씩 넘기는 길.
  const openLane = async () => {
    const lane = { held: false, chunks: [] };
    const server = net.createServer({ noDelay: true }, (client) => {
      const cache = net.connect({ port: 6379, host: 's1', noDelay: true });
      client.on('data', (data) => cache.write(data)).on('error', () => {}).on('close', () => cache.destroy());
      cache.on('error', () => {}).on('close', () => client.destroy());
      cache.on('data', (data) => {
        lane.chunks.push(() => client.write(data));
        if (!lane.held) lane.flush();
      });
    });
    lane.flush = () => lane.chunks.splice(0).forEach((send) => send());
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    lane.url = `redis://127.0.0.1:${server.address().port}`;
    lanes.push(lane);
    return lane;
  };

  const step = () => {
    const moves = [...parked.map((_, i) => () => parked.splice(i, 1)[0]()), ...lanes.filter(({ chunks }) => chunks.length).map(({ chunks }) => () => chunks.shift()())];
    if (moves.length) pick(moves)();
  };
  const hold = (held) => lanes.forEach((lane) => { lane.held = held; if (!held) lane.flush(); });

  // 일을 모두 끝낼 때까지 섞는다. 걸음 사이를 달리 두어 응답이 먼저 도착할 틈도 준다.
  const run = async (tasks) => {
    let left = tasks.length;
    hold(true);
    const done = Promise.all(tasks.map((task) => task().finally(() => { left -= 1; })));
    done.catch(() => {});
    while (left) {
      step();
      for (let i = Math.floor(random() * 6); i >= 0; i -= 1) await tick();
    }
    hold(false);
    return done;
  };
  return { turn, openLane, run };
};
