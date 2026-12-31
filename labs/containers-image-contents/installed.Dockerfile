# 의존성을 이미지 안에서 설치한다. 폴더는 root의 것이다
ARG BASE
FROM ${BASE}
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.mjs load.mjs find.mjs ./
CMD ["node", "server.mjs"]
