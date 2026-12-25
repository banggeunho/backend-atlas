FROM nginx:1.29.4-alpine AS proxy
RUN apk add --no-cache openssl \
 && openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj /CN=proxy \
    -keyout /etc/nginx/lab.key -out /etc/nginx/lab.crt
COPY nginx.conf /etc/nginx/nginx.conf

FROM alpine:3.23 AS client
RUN apk add --no-cache curl iproute2-tc
COPY measure.sh /measure.sh
CMD ["sh", "/measure.sh"]
