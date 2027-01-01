import { createHash } from 'node:crypto';

export const fingerprint = (contents) => {
  const hash = createHash('sha256');
  contents.forEach((content) => hash.update(content));
  return hash.digest('hex').slice(0, 10);
};

// 브라우저가 전에 받은 디자인 파일을 새 글에 입히면 그림이 검게 보인다. 내용이 바뀌면 주소도 바뀌게 한다.
export const stampAssets = (html, version) => html.replace(/((?:assets|images|thumbs)\/[\w.-]+\.(?:css|mjs|webp))"/g, `$1?v=${version}"`);
