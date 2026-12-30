// 정해 둔 답을 토큰마다 늦게 흘려보내는 가짜 모델. 만든 토큰의 수를 센다.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

export async function fakeModel({ first = 300, each = 20, count = 100, stopAt = Infinity } = {}) {
  const made = [];
  const server = createServer(async (req, res) => {
    const at = made.push(0) - 1;
    let open = true;
    res.on('close', () => { open = false; });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    await sleep(first);
    for (let i = 0; i < count && open; i += 1) {
      if (i === stopAt) return res.destroy();
      made[at] += 1;
      res.write(`data: ${JSON.stringify({ text: `조각${i} ` })}\n\n`);
      await sleep(each);
    }
    if (open) res.end('data: {"stop":"end"}\n\n');
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, made, close: () => { server.closeAllConnections(); return new Promise((done) => server.close(done)); } };
}

export async function* events(body) {
  let rest = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const parts = (rest + chunk).split('\n\n');
    rest = parts.pop();
    for (const part of parts) yield JSON.parse(part.replace(/^data: /, ''));
  }
}

export async function* callModel(url, signal) {
  const reply = await fetch(url, { signal });
  yield* events(reply.body);
}
