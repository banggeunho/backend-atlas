import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { removeFile, sendAndClose, sendWithPipe, sendWithPipelineOnly } from './send.mjs';
import { oneOf, positiveInteger } from './settings.mjs';

const send = oneOf('SEND', process.env.SEND, { pipe: sendWithPipe, pipeline: sendWithPipelineOnly, fixed: sendAndClose });
// 대개 사용자가 끊은 경우지만 이 오류만으로 확정할 수는 없어, 다른 오류와 나눠 기록한다.
const CLOSED_EARLY = ['ERR_STREAM_PREMATURE_CLOSE', 'ERR_STREAM_UNABLE_TO_PIPE'];
// 주문 내역을 조회해 만든 CSV를 대신한다. 소켓 버퍼보다 커야 중간에 끊을 틈이 있다.
const report = Buffer.alloc(positiveInteger('FILE_MIB', process.env.FILE_MIB) * 1024 * 1024, 'order\n');

const answer = async (res) => {
  const path = join('/reports', `${randomUUID()}.csv`);
  try {
    await writeFile(path, report);
    res.writeHead(200, { 'content-type': 'text/csv' });
    await send(path, res);
  } catch (error) {
    await removeFile(path);
    console.error(CLOSED_EARLY.includes(error.code) ? `응답이 일찍 닫힘: ${error.code}` : error.message);
    if (!res.headersSent) res.writeHead(500).end(error.code);
  }
};

const server = createServer((req, res) => (req.url === '/health' ? res.end('ok') : answer(res)));
server.listen(3000);
