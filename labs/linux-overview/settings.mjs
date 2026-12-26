export const positiveInteger = (name, value) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${name}은 1 이상의 정수여야 함: ${value}`);
  return number;
};
