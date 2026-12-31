# 한글 분석기를 넣은 작은 OpenSearch. 실습은 노드 하나, 힙 192MiB로 돌린다.
FROM debian:trixie-slim
ARG VERSION=3.10.1
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && mkdir /opt/search && curl -fsSL "https://artifacts.opensearch.org/releases/core/opensearch/${VERSION}/opensearch-min-${VERSION}-linux-$(dpkg --print-architecture | sed 's/amd64/x64/').tar.gz" | tar xz -C /opt/search --strip-components=1 \
 && /opt/search/bin/opensearch-plugin install --batch analysis-nori \
 && useradd -r search && chown -R search /opt/search
COPY opensearch.yml /opt/search/config/opensearch.yml
USER search
ENV OPENSEARCH_JAVA_OPTS="-Xms192m -Xmx192m -XX:TieredStopAtLevel=1"
CMD ["/opt/search/bin/opensearch"]
