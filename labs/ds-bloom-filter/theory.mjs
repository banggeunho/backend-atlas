// 블룸 필터의 이론식. 해시가 고르고 서로 독립이라고 본다.
export const bitsPerKey = (rate) => -Math.log(rate) / Math.LN2 ** 2;
export const hashCount = (rate) => Math.ceil(-Math.log2(rate));
export const falseRate = (bits, k, keys) => (1 - Math.exp((-k * keys) / bits)) ** k;
export const onShare = (bits, k, keys) => 1 - Math.exp((-k * keys) / bits);
export const bitsFor = (keys, rate) => Math.ceil(keys * bitsPerKey(rate));
export const anyOf = (rate, filters) => 1 - (1 - rate) ** filters;
export const eachFor = (total, filters) => 1 - (1 - total) ** (1 / filters);
