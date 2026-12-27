# 본문에 나눠 실은 조각을 이은 것
FROM node:26.15.1-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npmrc,\
target=/root/.npmrc \
  npm ci --omit=dev
COPY . .
RUN mkdir cache && chown node:node cache
USER node
CMD ["node", "server.mjs"]
