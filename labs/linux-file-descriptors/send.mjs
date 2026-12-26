import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

// 응답은 이미 끝났으므로 지우지 못해도 기록만 남긴다.
export const removeFile = (path) => rm(path, { force: true }).catch((error) => console.error(`임시 파일을 지우지 못함: ${error.message}`));

// 응답이 끝나면 파일을 지운다. 사용자가 중간에 끊으면 읽기 스트림은 열린 채 남는다.
export const sendWithPipe = (path, res) => {
  res.on('close', () => removeFile(path));
  createReadStream(path)
    .on('error', (error) => res.destroy(error))
    .pipe(res);
};

// 보내는 도중에 끊으면 둘 다 닫지만, 보내기 전에 이미 끊겼으면 파일을 닫지 않고 실패한다.
export const sendWithPipelineOnly = async (path, res) => {
  try {
    await pipeline(createReadStream(path), res);
  } finally {
    await removeFile(path);
  }
};

// 어떻게 끝나도 파일을 닫는다.
export const sendAndClose = async (path, res) => {
  const file = createReadStream(path);
  try {
    await pipeline(file, res);
  } finally {
    file.destroy();
    await removeFile(path);
  }
};
