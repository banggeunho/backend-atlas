FROM node:26.15.1-alpine
RUN --mount=type=secret,id=npmrc,target=/tmp/.npmrc test -s /tmp/.npmrc
