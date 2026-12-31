// 기준 클라이언트의 네이티브 바이너리를 Node.js 컨테이너에 맞춰 받는다. npm ci --ignore-scripts 다음에 한 번 실행한다.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { APP } from './settings.mjs';

const PACKAGE = fileURLToPath(new URL('./node_modules/@confluentinc/kafka-javascript/', import.meta.url));
const TOOL = fileURLToPath(new URL('./node_modules/@mapbox/node-pre-gyp/bin/node-pre-gyp', import.meta.url));

// 맥에서 실행해도 컨테이너의 리눅스용을 받는다. 빌드로 넘어가지 않고 없으면 실패한다.
execFileSync(process.execPath, [TOOL, 'install', '--update-binary', '--fallback-to-build=false',
  `--target=${APP.node}`, '--target_platform=linux', `--target_arch=${process.arch}`, `--target_libc=${APP.libc}`,
], { cwd: PACKAGE, stdio: 'inherit' });
