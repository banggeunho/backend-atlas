// 정산 파일 하나를 JOB초 동안 만드는 작업자. SIGTERM을 받으면 새 작업은 받지 않고 하던 것을 마친다.
// LIMIT초가 지나도 못 끝내면 남은 일을 적고 1로 끝낸다.
// process.exit()는 아직 나가지 않은 로그를 버릴 수 있어, 타이머를 지우고 스스로 끝나게 둔다.
const job = Number(process.env.JOB ?? 45) * 1000;
const limit = Number(process.env.LIMIT ?? 0) * 1000;
const log = (text) => process.stdout.write(`${text}\n`);

const timers = [];
const finish = (text, code) => {
  log(text);
  timers.forEach(clearTimeout);
  process.exitCode = code;
};
process.on('SIGTERM', () => {
  log('SIGTERM 받음, 새 작업을 받지 않음');
  if (limit) timers.push(setTimeout(finish, limit, '제한 시간 초과, 남은 일: 정산 파일 A-102', 1));
});
log('ready 정산 파일 A-102 시작');
timers.push(setTimeout(finish, job, '정산 파일 A-102 끝', 0));
