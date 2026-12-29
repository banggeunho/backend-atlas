FROM node:24.22.2-alpine
WORKDIR /lab
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY *.mjs ./
CMD ["node", "load.mjs"]
