// 본문에 실은 시작 확인 코드. 의존하는 것은 주입받는다.
import { createServer } from 'node:http';

export const createApp = ({ pool, loadProducts, answer, exit, log = console.error }) => {
  let ready = false;
  const prepare = async () => {
    await pool.query('SELECT 1');
    await loadProducts();
    ready = true;
  };
  const onRequest = (req, res) => {
    if (!ready) {
      res.writeHead(503);
      return res.end();
    }
    if (req.url === '/health') return res.end();
    answer(req, res);
  };
  const server = createServer(onRequest);
  const started = prepare().catch((error) => { log('시작 실패', error); exit(1); });
  return { server, started };
};
