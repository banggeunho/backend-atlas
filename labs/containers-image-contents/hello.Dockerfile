FROM scratch
ARG BIN
COPY ${BIN} /server
ENTRYPOINT ["/server"]
