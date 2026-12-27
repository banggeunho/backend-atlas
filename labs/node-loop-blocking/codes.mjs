// 같은 문자열을 받아들이지만, 맞지 않는 입력에서 걸리는 시간이 크게 다르다.
export const RISKY = /^([A-Z0-9]+-?)+$/;
export const SAFE = /^[A-Z0-9]+(-[A-Z0-9]+)*-?$/;
const MAX_LENGTH = 40;

export const isProductCode = (text) => typeof text === 'string' && text.length <= MAX_LENGTH && SAFE.test(text);
