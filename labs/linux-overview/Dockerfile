FROM node:26.15.1-slim
RUN apt-get update && apt-get install -y --no-install-recommends strace procps sysstat iproute2 && rm -rf /var/lib/apt/lists/*
WORKDIR /lab
COPY *.mjs ./
RUN mkdir data
CMD ["node", "server.mjs"]
