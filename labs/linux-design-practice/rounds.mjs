export const readRounds = (text = '1') => {
  const rounds = Number(text);
  if (Number.isSafeInteger(rounds) && rounds > 0) return rounds;
  throw new Error(`${text}: 반복 횟수는 양의 정수여야 합니다`);
};
