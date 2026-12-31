// Airflow 이미지로 Python 장면 하나를 실행하고 마지막 줄의 결과를 돌려준다. 호스트에서 쓴다.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const IMAGE = process.env.LAB_AIRFLOW_IMAGE ?? 'apache/airflow:slim-3.4.1-python3.13';
const LABS = fileURLToPath(new URL('../', import.meta.url));
const CONTENT = fileURLToPath(new URL('../../content/', import.meta.url));
const SETTINGS = {
  PYTHONPATH: '/work/labs/airflow-common',
  AIRFLOW__CORE__LOAD_EXAMPLES: 'False',
  AIRFLOW__CORE__DAGS_FOLDER: '/tmp/dags',
  AIRFLOW__LOGGING__LOGGING_LEVEL: 'WARNING',
};

// 컨테이너는 장면마다 새로 띄운다. 메모리 합계는 512MiB다.
export const runScene = (name, file, scene, { settings = {}, limit = 180 } = {}) => {
  if (!/^node-pg-batch-[a-z0-9-]+$/.test(name)) throw new Error(`컨테이너 이름은 node-pg-batch-로 시작해야 함: ${name}`);
  const env = Object.entries({ ...SETTINGS, ...settings }).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  const { status, stdout, stderr } = spawnSync('docker', ['run', '--rm', '--name', name, '--network', 'none', '--memory', '512m', '--memory-swap', '512m', '--pids-limit', '300', '--init',
    '-v', `${LABS}:/work/labs:ro`, '-v', `${CONTENT}:/work/content:ro`, ...env, '--entrypoint', 'timeout', IMAGE, String(limit), 'python', `/work/labs/${file}`, scene], { encoding: 'utf8', timeout: (limit + 30) * 1000 });
  if (status !== 0) throw new Error(`${file} ${scene}: ${status}(으)로 끝남\n${stdout}${stderr}`);
  return JSON.parse(stdout.trim().split('\n').at(-1));
};
