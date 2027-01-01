# backend-atlas

백엔드와 시스템 아키텍처를 그림, 애니메이션, 측정한 결과로 공부하는 책입니다. 휴대폰에서도 읽을 수 있습니다.

읽기: https://banggeunho.github.io/backend-atlas/

## 구성

- `content/`: 장마다 JSON 파일 하나. 형식은 [집필 안내](docs/writing-guide.md)에 있습니다.
- `labs/`: 본문에 실은 값을 확인할 때 쓴 코드. 읽는 데는 필요하지 않습니다. Docker로 실행합니다. 일부는 특권 컨테이너를 쓰므로 개인 PC에서만 실행하세요.
- `videos/`: 영상마다 제목, 다루는 장, 대본을 적은 JSON과 썸네일. 영상 파일은 릴리스에 있습니다.
- `src/`: JSON을 정적 페이지로 바꾸는 생성기. 외부 의존성이 없습니다.

본문의 사례와 쇼핑몰은 가상입니다. 측정값은 개인 PC에서 얻은 것이라 환경에 따라 달라집니다.

## 명령

Node.js 24 이상이 필요합니다.

```sh
npm run check  # 장의 형식과 용어 검사
npm test       # 생성기 테스트
npm run build  # dist/에 페이지 생성
node tools/draw-thumbs.mjs <영상 이름>  # 썸네일 그리기 (Chrome과 cwebp 필요)
```

## 영상 더하기

1. `videos/<이름>.json`을 쓰고 썸네일을 그립니다.
2. 원본을 `videos-source` 릴리스에 `<이름>.mp4`로 올립니다.
3. Actions의 `videos` 작업을 실행합니다. 게시용 크기로 줄여 `videos-web` 릴리스에 둡니다.
4. main에 올리면 배포 작업이 영상을 받아 사이트에 넣습니다.
