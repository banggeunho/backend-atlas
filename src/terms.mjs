// 실무에서 쓰지 않는 직역. 왼쪽이 본문에 나오면 오른쪽으로 바꾼다.
export const TERMS = {
  '부하 분산기': '로드 밸런서',
  '전송망': 'CDN',
  '이름 조회': 'DNS 조회',
  '버전 열': '버전 컬럼',
  '조건 단 UPDATE': '조건부 UPDATE',
  '행 잠금': '행 락(row lock)',
  '잠금': '락',
  '교착': '데드락',
  '쓰기 편향': 'write skew',
  '연결 풀': '커넥션 풀',
  '유휴 제한': 'idle timeout',
  '유휴 시간': 'idle timeout',
  '종료 신호': 'FIN 패킷',
  '재설정 신호': 'RST 패킷',
  '규약': '프로토콜',
  'TLS 협상': 'TLS 핸드셰이크',
  '첫 바이트': 'TTFB',
  '적중': '캐시 히트',
  '사본': '캐시된 응답이나 복제본',
  '주 DB': '프라이머리 DB',
  '복제 DB': '레플리카',
  '상태 확인': '헬스 체크',
  '파일 저장소': '오브젝트 스토리지',
  '배압': 'backpressure',
  '머리글': '헤더',
  '색인': '인덱스',
  '질의': '쿼리',
  '분할기': '파티셔너',
  '재시도 폭풍': 'retry storm',
  '회로 차단기': 'circuit breaker',
  '격벽': 'bulkhead',
  '마감 시각': '데드라인',
  '멱등 키': '멱등키',
  '멱등성 키': '멱등키',
  '구독자 무리': '컨슈머 그룹',
};

export const findLiteralTerms = (raw) =>
  Object.entries(TERMS)
    .filter(([avoid]) => new RegExp(`(?<![가-힣])${avoid}`).test(raw))
    .map(([avoid, use]) => `직역 용어: ${avoid} → ${use}`);
