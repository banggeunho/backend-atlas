export const positiveInteger = (name, value) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${name}은 1 이상의 정수여야 함: ${value}`);
  return number;
};

export const oneOf = (name, value, allowed) => {
  if (!Object.hasOwn(allowed, value ?? '')) throw new Error(`${name}은 ${Object.keys(allowed).join(', ')} 가운데 하나여야 함: ${value}`);
  return allowed[value];
};
