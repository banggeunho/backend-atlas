// 받은 시그널의 이름을 적는다.
['SIGINT', 'SIGTERM'].forEach((name) => process.on(name, () => {
  console.log(`서버가 ${name} 받음`);
  process.exit(0);
}));
setInterval(() => {}, 1_000);
setTimeout(() => {
  console.log('서버가 아무것도 받지 못함');
  process.exit(0);
}, 3_000);
