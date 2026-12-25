#!/bin/sh
# 루트 CA → 중간 CA → 서버 인증서를 만든다. 실험 전용이며 이미지 안에만 남는다.
set -eu
mkdir -p certs && cd certs

key() { openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1.key"; }
csr() { key "$1"; openssl req -new -key "$1.key" -subj "/CN=$2" -out "$1.csr"; }

# issue <이름> <발급자> <확장> [x509 추가 옵션]
issue() {
  name=$1 ca=$2 ext=$3
  shift 3
  printf '%b\n' "$ext" > "$name.ext"
  openssl x509 -req -in "$name.csr" -CA "$ca.pem" -CAkey "$ca.key" \
    -set_serial "0x$(openssl rand -hex 8)" -extfile "$name.ext" -out "$name.pem" "$@"
}

ca_ext='basicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid'
leaf_ext() {
  printf '%s' "basicConstraints=CA:false\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:$1\nauthorityKeyIdentifier=keyid\nauthorityInfoAccess=caIssuers;URI:http://api.pay.test:8080/int.crt"
}

key root
openssl req -x509 -new -key root.key -subj '/CN=Lab Root CA' -days 3650 \
  -addext 'basicConstraints=critical,CA:true' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' -out root.pem

csr int 'Lab Intermediate CA'
issue int root "$ca_ext" -days 1825

csr good api.pay.test
issue good int "$(leaf_ext api.pay.test)" -days 1825

# 인증서 교체 확인에 쓰는 새 인증서
csr renewed api.pay.test
issue renewed int "$(leaf_ext api.pay.test)" -days 1825

csr wrong old.pay.test
issue wrong int "$(leaf_ext old.pay.test)" -days 1825

csr expired api.pay.test
issue expired int "$(leaf_ext api.pay.test)" \
  -not_before 20240101000000Z -not_after 20240401000000Z

for name in good renewed wrong expired; do
  cat "$name.pem" int.pem > "$name-fullchain.pem"
done
cat root.pem int.pem > root-and-int.pem
