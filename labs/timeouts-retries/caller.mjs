import http from 'node:http';

const { NEXT, ATTEMPTS } = process.env;

const attempt = () => fetch(NEXT).then((res) => res.arrayBuffer().then(() => res.ok), () => false);

const callWithRetry = async () => {
  for (let i = 0; i < Number(ATTEMPTS); i += 1) {
    if (await attempt()) return 200;
  }
  return 503;
};

http.createServer(async (req, res) => res.writeHead(await callWithRetry()).end()).listen(3000);
