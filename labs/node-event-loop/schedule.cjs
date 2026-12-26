// 네 가지로 예약하고, 모두 실행된 뒤 순서를 알려 준다. 늦게 실행되는 것부터 적었다.
exports.schedule = (done) => {
  const order = [];
  const add = (name) => () => order.push(name) === 5 && done(order);
  setTimeout(add('timeout'), 0);
  setImmediate(add('immediate'));
  Promise.resolve().then(add('promise'));
  process.nextTick(add('nextTick'));
  add('sync')();
};
exports.print = (order) => console.log(order.join(' '));
