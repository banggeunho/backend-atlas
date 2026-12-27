// 패키지의 안내 문구를 거치지 않고 네이티브 모듈 파일을 바로 읽어, 로더가 남기는 문구를 본다.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = '/app/node_modules/@img';
for (const name of readdirSync(root).filter((n) => /^sharp-(linux|linuxmusl|darwin)/.test(n))) {
  const folder = `${root}/${name}/lib`;
  const file = readdirSync(folder).find((n) => n.endsWith('.node'));
  try {
    require(`${folder}/${file}`);
    console.log(name, '읽음');
  } catch (error) {
    console.log(name, '|', error.code, '|', error.message.split('\n')[0]);
  }
}
