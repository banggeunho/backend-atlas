// 2장의 암호화 코드 위에 이 장의 코드를 얹는다
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const before = openChapter('security/02-encryption');
const base = {
  ...(await before.evaluate('어느 줄의 값인지 묶어서 암호화하기', { createCipheriv, randomBytes }, ['lock'])),
  ...(await before.evaluate('확인이 끝난 뒤에만 값을 돌려주기', { createDecipheriv }, ['open'])),
};
export const toolsFrom = async (source) => ({
  ...base,
  ...(await evaluate(source, { ...base, randomBytes }, ['newDataKey', 'rewrap'])),
});
