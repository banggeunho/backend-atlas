import { createServer } from 'node:http';
import { discount } from './coupon.mjs';

createServer((req, res) => {
  const total = Number(new URL(req.url, 'http://x').searchParams.get('total'));
  res.end(String(discount(total)));
}).listen(3000);
