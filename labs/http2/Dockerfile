ARG NODE_VERSION=24.22.2
FROM node:${NODE_VERSION}-alpine
RUN apk add --no-cache iproute2-minimal iproute2-tc iptables nghttp2 openssl
WORKDIR /lab
COPY *.mjs ./
CMD ["node", "server.mjs"]
