FROM node:26.15.1-alpine
COPY .npmrc /tmp/.npmrc
RUN test -s /tmp/.npmrc
RUN rm /tmp/.npmrc
