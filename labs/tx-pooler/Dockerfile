# PostgreSQL 이미지에 PgBouncer를 더한다. 처음 한 번 만든다.
#   docker build -t node-pg-tx-pooler:19.0 labs/tx-pooler
#   docker build -t node-pg-tx-pooler:18.7 --build-arg BASE=postgres:18.7-trixie labs/tx-pooler
# 바탕 이미지에 PostgreSQL 공식 apt 저장소가 이미 등록되어 있다. 받은 파일은 apt가 서명으로 확인하고, 해시를 한 번 더 견준다.
ARG BASE=postgres:19.0-trixie@sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8
FROM ${BASE}
RUN set -eu; cd /tmp; apt-get update; \
    apt-get download pgbouncer=1.26.2-1.pgdg13+1; ls -l pgbouncer_*.deb; sha256sum pgbouncer_*.deb; \
    test "$(dpkg --print-architecture)" != arm64 || echo "08c6b07c25f936b434b8b28cbece85a0c641715297dec6e704549f0b889599db  $(ls pgbouncer_*.deb)" | sha256sum -c -; \
    apt-get install -y --no-install-recommends ./pgbouncer_*.deb; rm -rf ./pgbouncer_*.deb /var/lib/apt/lists/*; pgbouncer --version
