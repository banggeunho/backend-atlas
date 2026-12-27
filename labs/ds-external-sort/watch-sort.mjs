// sort 하나를 띄우고 끝날 때까지 임시 폴더와 결과의 크기, 실제로 쓴 메모리의 최댓값을 되풀이해 본다.
// 보는 사이에 놓친 값이 있을 수 있어 모형(gnuTemps의 peak)과 견준다.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';

const [memory, ways, input] = process.argv.slice(2);
const TEMP = '/work/tmp';
const OUT = '/work/out';
const sizeOf = (path) => { try { return statSync(path).size; } catch { return 0; } };
const child = spawn('sort', ['-S', memory, `--batch-size=${ways}`, '--parallel=1', '-T', TEMP, input, '-o', OUT], { stdio: 'inherit' });
const peak = { temp: 0, both: 0, rss: 0 };
let done = false;
const look = () => {
  const temp = readdirSync(TEMP).reduce((sum, name) => sum + sizeOf(`${TEMP}/${name}`), 0);
  peak.temp = Math.max(peak.temp, temp);
  peak.both = Math.max(peak.both, temp + sizeOf(OUT));
  try { peak.rss = Math.max(peak.rss, Number(readFileSync(`/proc/${child.pid}/status`, 'utf8').match(/VmHWM:\s+(\d+)/)?.[1] ?? 0)); } catch { /* 이미 끝났다 */ }
  if (!done) setImmediate(look);
};
child.on('exit', (code) => {
  done = true;
  if (code) process.exit(1);
  console.log([memory, ways, sizeOf(input), peak.temp, peak.both, peak.rss * 1024].join('\t'));
});
look();
