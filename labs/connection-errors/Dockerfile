FROM node:24.22.2-alpine
RUN apk add --no-cache iptables iproute2-minimal iproute2-ss tcpdump
WORKDIR /lab
COPY *.mjs ./
CMD ["node", "errors.mjs"]
