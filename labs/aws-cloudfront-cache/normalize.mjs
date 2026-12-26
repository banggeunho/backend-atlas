// CloudFront Functions(JavaScript 런타임 2.0, viewer request)에 올리는 함수. 파일에서는 시험하려고 export를 붙였다.
const KNOWN = ['KRW', 'USD'];

export function handler(event) {
  const cookies = event.request.cookies;
  const sent = cookies.currency;
  const value = sent ? sent.value.toUpperCase() : '';
  const ok = KNOWN.includes(value);
  cookies.currency = {
    value: ok ? value : 'KRW',
  };
  return event.request;
}
