// 이 실험의 구성에서만 맞는 규칙이다. 실제 AWS에서는 CloudFront의 오류 응답 변환과
// ALB의 고정 응답 때문에 상태 코드만으로 만든 곳을 정할 수 없다.
export const judge = ({ error, status, edge, lb }) => {
  if (error === 'ENOTFOUND') return 'DNS 실패';
  if (error) return '연결 실패';
  if (!edge) return '알 수 없음';
  if (edge.cache === 'HIT') return '엣지 캐시';
  if (!lb) return '엣지';
  if (lb.status !== status) return '엣지';
  return lb.target === '-' ? 'LB' : '서버';
};
