// 편의점 결제를 받아 주는 결제사. 입금, 닫기, 조회를 원하는 순서로 부른다.
export const voucherPsp = () => {
  let state = 'open';
  let deaf = false;
  return {
    deposit: () => { if (state === 'open') state = 'paid'; return state === 'paid'; },
    look: async () => state,
    // 닫기 요청이 닿기 전에 사라지면 답이 없다.
    close: async () => {
      if (deaf) { deaf = false; return null; }
      if (state === 'open') state = 'closed';
      return state;
    },
    loseNextClose: () => { deaf = true; },
    paid: () => state === 'paid',
  };
};
