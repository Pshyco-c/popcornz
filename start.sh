#!/bin/sh
tailscaled --tun=userspace-networking --socks5-server=127.0.0.1:1080 &
sleep 2
tailscale up --authkey="${TAILSCALE_AUTHKEY}" --exit-node="${TAILSCALE_EXIT_NODE}" --accept-dns=false
exec gunicorn -w 1 -k gthread --threads 4 --timeout 120 -b 0.0.0.0:${PORT:-10000} app:app