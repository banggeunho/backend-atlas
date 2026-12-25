FROM node:24.22.2-alpine
RUN apk add --no-cache iproute2-minimal iproute2-tc iproute2-ss iptables iputils-ping tcpdump
WORKDIR /lab
COPY *.mjs ./
