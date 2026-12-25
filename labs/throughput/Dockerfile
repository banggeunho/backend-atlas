FROM node:24.22.2-alpine
RUN apk add --no-cache iproute2-minimal iproute2-tc iproute2-ss tcpdump
WORKDIR /lab
COPY *.mjs ./
