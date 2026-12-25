FROM golang:1.27.5-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -o /lab .

FROM alpine:3.23 AS lab
RUN apk add --no-cache iproute2-minimal iproute2-tc iptables
COPY --from=build /lab /usr/local/bin/lab
ENTRYPOINT ["lab"]

FROM lab AS browser
RUN apk add --no-cache chromium nodejs
COPY browser.mjs /browser.mjs
ENTRYPOINT ["node", "/browser.mjs"]

FROM alpine:3.23 AS certs
RUN apk add --no-cache openssl
CMD ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "7", "-subj", "/CN=shop.test", "-keyout", "/certs/lab.key", "-out", "/certs/lab.crt"]
