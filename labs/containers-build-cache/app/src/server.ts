import express from 'express';
import { notice } from './notice.js';

const app = express();
app.get('/health', (_req, res) => {
  res.send('ok');
});
app.get('/notice', (_req, res) => {
  res.json({ notice });
});
app.listen(3000, () => console.log('ready'));
