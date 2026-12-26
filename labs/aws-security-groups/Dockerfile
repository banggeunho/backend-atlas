FROM node:24.22.2-alpine
RUN apk add --no-cache iptables iproute2-minimal
WORKDIR /lab
COPY *.mjs ./
CMD ["node", "lab.mjs", "filter"]
