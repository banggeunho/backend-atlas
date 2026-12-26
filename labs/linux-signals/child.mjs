// 서버가 띄운 작업 프로세스를 대신한다. SIGTERM을 받으면 1초 동안 정리하고 끝난다.
process.on('SIGTERM', () => {
  console.log('자식: SIGTERM 받음');
  setTimeout(() => {
    console.log('자식: 정리 끝');
    process.exit(0);
  }, 1_000);
});
setInterval(() => {}, 1_000);
console.log('ready');
