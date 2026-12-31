// 잘 읽히는 네이티브 모듈에서 CPU 표시(ELF 첫머리의 e_machine) 두 바이트만 바꿔도 "파일이 없다"고 나오는지 본다.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const X86_64 = 0x3e;
const folder = '/app/node_modules/@img/sharp-linux-arm64/lib';
const original = `${folder}/${readdirSync(folder).find((n) => n.endsWith('.node'))}`;
const marked = `${folder}/marked.node`;
const bytes = readFileSync(original);
console.log('원래 표시', bytes.readUInt16LE(18).toString(16));
bytes.writeUInt16LE(X86_64, 18);
writeFileSync(marked, bytes);

const read = (file) => {
  try {
    require(file);
    return '읽음';
  } catch (error) {
    return error.message.split('\n')[0];
  }
};
console.log('표시를 바꾼 파일이 있나', existsSync(marked));
console.log('표시를 바꾼 파일:', read(marked));
console.log('원래 파일:', read(original));
