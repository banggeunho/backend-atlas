// 여섯 알림을 네 가지로 확인한다. 서명은 실제 HMAC이고, 확인하는 코드는 원고에서 읽는다.
export const KEY = Buffer.from('shared-with-payment-company');
export const NOW = 1_800_000_000;
const DAY = 86_400;
const body = (amount) => Buffer.from(JSON.stringify({ orderId: 'A-1', amount }));

export const notesOf = (sign) => {
  const real = (id, at, raw = body(39000)) => ({ id, at: String(at), raw, signature: sign(KEY, id, at, raw).toString('base64') });
  const sent = real('n-1', NOW - 5);
  const minute = real('n-2', NOW - 60);
  const old = real('n-3', NOW - DAY);
  return {
    seen: ['n-2', 'n-3'],
    notes: {
      '진짜 알림': sent,
      '지어낸 알림': { ...sent, id: 'n-9', signature: Buffer.alloc(32, 7).toString('base64') },
      '금액을 고친 알림': { ...sent, raw: body(390) },
      '하루 전 알림을 다시 보냄': old,
      '하루 전 알림의 때만 고침': { ...old, at: String(NOW) },
      '1분 전 알림을 다시 보냄': minute,
    },
  };
};

const attempt = (run) => { try { run(); return true; } catch { return false; } };
export const T1 = ({ sign, check }) => {
  const { seen, notes } = notesOf(sign);
  return Object.entries(notes).map(([label, note]) => {
    // 때를 보지 않는 확인은, 알림이 적힌 바로 그때에 확인한 것과 같다.
    const signed = attempt(() => check(note, [KEY], Number(note.at)));
    const fresh = attempt(() => check(note, [KEY], NOW));
    const word = (ok) => (ok ? '처리함' : '거절');
    return [label, '처리함', word(signed), word(fresh), fresh && seen.includes(note.id) ? '이미 한 것' : word(fresh)];
  });
};

export const bodies = ['{"amount":39000}', '{"amount": 39000}', '{"amount":39000.0}', '{"name":"\\uc154\\uce20"}', '{"id":12345678901234567890}'];
export const T2 = ({ sign }) => bodies.map((text) => {
  const again = JSON.stringify(JSON.parse(text));
  const tag = (value) => sign(KEY, 'n-1', NOW, Buffer.from(value)).toString('hex');
  return [text, again, tag(text) === tag(again) ? '맞음' : '다름'];
});
