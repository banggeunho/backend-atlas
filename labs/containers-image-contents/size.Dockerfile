ARG BASE=node:26.15.1-alpine
FROM ${BASE} AS base
WORKDIR /app
COPY big.bin ./

FROM base AS removed
RUN rm big.bin

FROM base AS chowned
RUN chown -R node:node /app

FROM ${BASE} AS copied
WORKDIR /app
COPY --chown=node:node big.bin ./
