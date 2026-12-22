# The SnapOtter WSL launcher distro (spec 4.2): Alpine, GNU tar for the
# runtime's xattrs and numeric owners, util-linux for unshare, mount --rbind,
# nsenter and flock. build.sh exports it to a plain tar for wsl --import.
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache tar util-linux \
 && mkdir -p /runtimes /data /var/lib/snapotter \
 && rm -f /etc/motd
COPY rootfs/ /
RUN chmod 0644 /etc/wsl.conf /opt/launcher/VERSION \
 && chmod 0755 /opt/launcher/*.sh \
 && chmod 0644 /opt/launcher/lib.sh \
 && . /opt/launcher/lib.sh && launcher_sums /opt/launcher >/tmp/sums \
 && mv /tmp/sums /opt/launcher/SHA256SUMS && launcher_intact /opt/launcher
