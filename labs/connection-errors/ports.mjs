export const PORTS = {
  refused: 9001, // 연결을 기다리는 프로세스가 없다
  dropped: 9002, // 방화벽이 패킷을 버린다
  reset: 9003, // 요청을 읽은 뒤 RST로 끊는다
  closed: 9004, // 연결을 받자마자 닫는다
  halfOpen: 9005, // 연결한 뒤에 경로가 끊긴다
  answered: 9006, // 응답을 보내고 FIN으로 닫는다
};

export const CUT_AFTER_MS = 1000;
