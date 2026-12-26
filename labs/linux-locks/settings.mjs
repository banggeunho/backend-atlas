// setTimeout은 이보다 큰 값을 1ms로 바꾼다.
const MAX = 2 ** 31 - 1;

export const positiveInteger = (name, value) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > MAX) throw new Error(`${name}은 1~${MAX}의 정수여야 함: ${value}`);
  return number;
};

export const oneOf = (name, value, allowed) => {
  if (!allowed.includes(value)) throw new Error(`${name}은 ${allowed.join(', ')} 중 하나여야 함: ${value}`);
  return value;
};
