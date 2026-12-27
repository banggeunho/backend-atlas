FROM node:26.15.1-alpine
ARG NPM_TOKEN
RUN echo "//npm.example.com/:_authToken=$NPM_TOKEN" > /tmp/npmrc && rm /tmp/npmrc
