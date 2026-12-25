// 결제사 API를 한 번 부르고 결과를 한 줄로 낸다.
const port = process.argv[2];

try {
  const res = await fetch(`https://api.pay.test:${port}/`);
  console.log(`${res.status} ${await res.text()}`);
} catch (error) {
  console.log(error.cause?.code ?? error.message);
}
