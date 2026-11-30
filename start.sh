#!/bin/sh
HTTP_PROXY= HTTPS_PROXY= ALL_PROXY= http_proxy= https_proxy= all_proxy= tailscaled --tun=userspace-networking --socks5-server=127.0.0.1:1080 &
sleep 2
HTTP_PROXY= HTTPS_PROXY= ALL_PROXY= http_proxy= https_proxy= all_proxy= tailscale up --authkey="${TAILSCALE_AUTHKEY}" --exit-node="${TAILSCALE_EXIT_NODE}" --accept-dns=false --timeout=15s
exec gunicorn -w 1 -k gthread --threads 4 --timeout 120 -b 0.0.0.0:${PORT:-10000} app:app