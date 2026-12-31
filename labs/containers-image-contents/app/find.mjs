// sharp가 실행 환경을 보고 찾는 패키지의 이름과, 안내문에 가려진 원래 오류를 본다.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runtimePlatformArch } = require('/app/node_modules/sharp/dist/libvips.cjs');
const wanted = `@img/sharp-${runtimePlatformArch()}`;
console.log('찾는 패키지', wanted);
console.log('있는 패키지', readdirSync('/app/node_modules/@img').join(' '));
try {
  require(`${wanted}/sharp.node`);
  console.log('읽음');
} catch (error) {
  console.log(error.code, '|', error.message.split('\n')[0]);
}
