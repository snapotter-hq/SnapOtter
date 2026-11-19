# A stand-in runtime for the launcher tests (not shipped). Same Alpine pin as
# the launcher; busybox-extras adds httpd. BuildKit mounts /etc/resolv.conf
# read-only during RUN, and docker export ships the empty one the runtime
# needs as a mount point.
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache busybox-extras \
 && mkdir -p /etc/snapotter /data /usr/local/bin \
 && printf "export PORT='1349'\nexport FAKE_IMAGE_ENV='yes'\ncd '/'\n" >/etc/snapotter/image-env \
 && printf '0.0.9-r1\n' >/etc/snapotter/runtime-version
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh
