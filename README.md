# backend-atlas

백엔드와 시스템 아키텍처를 그림, 애니메이션, 측정한 결과로 공부하는 책입니다. 휴대폰에서도 읽을 수 있습니다.

읽기: https://banggeunho.github.io/backend-atlas/

## 구성

- `content/`: 장마다 JSON 파일 하나. 형식은 [집필 안내](docs/writing-guide.md)에 있습니다.
- `labs/`: 본문에 실은 값을 확인할 때 쓴 코드. 읽는 데는 필요하지 않습니다. Docker로 실행합니다. 일부는 특권 컨테이너를 쓰므로 개인 PC에서만 실행하세요.
- `src/`: JSON을 정적 페이지로 바꾸는 생성기. 외부 의존성이 없습니다.

본문의 사례와 쇼핑몰은 가상입니다. 측정값은 개인 PC에서 얻은 것이라 환경에 따라 달라집니다.

## 명령

Node.js 24 이상이 필요합니다.

```sh
npm run check  # 장의 형식과 용어 검사
npm test       # 생성기 테스트
npm run build  # dist/에 페이지 생성
```
