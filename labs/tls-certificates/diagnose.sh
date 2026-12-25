#!/bin/sh
# 서버가 보내는 인증서와 체인·이름 검증 결과를 본다.
# -servername은 SNI만 정하므로 이름 검증은 따로 켠다.
for port in 8441 8442 8443; do
  echo "== 포트 $port"
  openssl s_client -connect "api.pay.test:$port" \
    -servername api.pay.test -CAfile certs/root.pem \
    -verify_hostname api.pay.test \
    -showcerts </dev/null 2>/dev/null |
    grep -E '^ *[0-9]+ s:|^ +i:|^Verify return code'
done
