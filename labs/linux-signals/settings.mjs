// Node.js의 타이머는 이보다 긴 시간을 1ms로 바꾼다.
const LONGEST_TIMER_MS = 2_147_483_647;

export const milliseconds = (name, value) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > LONGEST_TIMER_MS) throw new Error(`${name}은 1 이상 ${LONGEST_TIMER_MS} 이하의 정수여야 함: ${value}`);
  return number;
};

export const oneOf = (name, value, choices) => {
  if (!Object.hasOwn(choices, value)) throw new Error(`${name}은 ${Object.keys(choices).join(', ')} 가운데 하나여야 함: ${value}`);
  return choices[value];
};
