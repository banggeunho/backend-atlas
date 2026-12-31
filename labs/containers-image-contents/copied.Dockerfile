# 빌드하는 폴더의 node_modules를 그대로 담는다
ARG BASE
FROM ${BASE}
WORKDIR /app
COPY . .
CMD ["node", "server.mjs"]
