#!/usr/bin/env python3
"""Static IPv4 for the macOS VM's gvproxy network, using only the image's Python.

The image has no ip, ifconfig, DHCP client or busybox, and the kernel has no
CONFIG_IP_PNP, so this brings lo and the one NIC up with the SIOCSIF* ioctls
and adds the default route with SIOCADDRT.

Usage: vm-net.py <address>/<prefix> <gateway> [interface]
Without an interface it takes the one NIC backed by a device (virtio-net).
"""
import fcntl
import os
import socket
import struct
import sys

SIOCADDRT = 0x890B
SIOCGIFFLAGS = 0x8913
SIOCSIFFLAGS = 0x8914
SIOCGIFADDR = 0x8915
SIOCSIFADDR = 0x8916
SIOCSIFNETMASK = 0x891C
IFF_UP = 0x1
RTF_UP = 0x1
RTF_GATEWAY = 0x2
IFREQ_SIZE = 40  # sizeof(struct ifreq) on 64-bit Linux
# struct rtentry, native layout; the trailing 0L pads it to sizeof (120 on arm64).
RTENTRY = "@L16s16s16sHhLPhPLLH0L"


def sockaddr_in(address):
    return struct.pack("=HH4s8x", socket.AF_INET, 0, socket.inet_aton(address))


def ifreq(name, payload=b""):
    return struct.pack(f"16s{IFREQ_SIZE - 16}s", name.encode(), payload)


def bring_up(sock, name):
    current = fcntl.ioctl(sock, SIOCGIFFLAGS, ifreq(name))
    flags = struct.unpack_from("h", current, 16)[0]
    fcntl.ioctl(sock, SIOCSIFFLAGS, ifreq(name, struct.pack("h", flags | IFF_UP)))


def nic():
    names = sorted(n for n in os.listdir("/sys/class/net") if os.path.exists(f"/sys/class/net/{n}/device"))
    if len(names) != 1:
        sys.exit(f"vm-net: expected exactly one NIC backed by a device, found {names}")
    return names[0]


def main():
    address, prefix = sys.argv[1].split("/")
    gateway = sys.argv[2]
    mask = socket.inet_ntoa(struct.pack("!I", (0xFFFFFFFF << (32 - int(prefix))) & 0xFFFFFFFF))
    name = sys.argv[3] if len(sys.argv) > 3 else nic()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        bring_up(sock, "lo")  # the kernel gives lo 127.0.0.1/8 when it comes up
        fcntl.ioctl(sock, SIOCSIFADDR, ifreq(name, sockaddr_in(address)))
        fcntl.ioctl(sock, SIOCSIFNETMASK, ifreq(name, sockaddr_in(mask)))
        bring_up(sock, name)
        route = struct.pack(
            RTENTRY,
            0,
            sockaddr_in("0.0.0.0"),
            sockaddr_in(gateway),
            sockaddr_in("0.0.0.0"),
            RTF_UP | RTF_GATEWAY,
            0, 0, 0, 0, 0, 0, 0, 0,
        )
        try:
            fcntl.ioctl(sock, SIOCADDRT, route)
        except FileExistsError:
            pass
        got = socket.inet_ntoa(fcntl.ioctl(sock, SIOCGIFADDR, ifreq(name))[20:24])
    print(f"vm-init: network {name} {got}/{prefix}, default via {gateway}, lo up", flush=True)


if __name__ == "__main__":
    main()
