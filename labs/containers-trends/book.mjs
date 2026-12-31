// 본문의 표에 실은 값을 출력한다.
import { compareAfterMove } from './actions.mjs';
import { deploy } from './early-success.mjs';
import { compare } from './scaling.mjs';

const results = [...Array(5).fill('ok'), ...Array(5).fill('fail')];
[50, 100].forEach((healthyPercent) => console.log(healthyPercent, deploy({ desired: 10, healthyPercent, results })));
[23, 120].forEach((start) => console.log(`시작 ${start}초`, compare(start)));
console.log(compareAfterMove());
