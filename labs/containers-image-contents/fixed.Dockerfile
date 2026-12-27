FROM node:26.15.1-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.mjs ./
RUN mkdir cache && chown node:node cache
USER node
CMD ["node", "server.mjs"]
