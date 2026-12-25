FROM node:24.22.2-alpine
RUN apk add --no-cache 'openssl=~3.5'
WORKDIR /lab
COPY certs.sh ./
RUN sh certs.sh
COPY *.mjs diagnose.sh ./
