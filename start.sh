#!/bin/sh
if [ -f /etc/secrets/wireproxy.conf ]; then
  wireproxy -c /etc/secrets/wireproxy.conf &
  sleep 2
else
  echo "Warning: /etc/secrets/wireproxy.conf not found; starting without wireproxy." >&2
fi
exec gunicorn -w 1 -k gthread --threads 32 --timeout 120 -b 0.0.0.0:${PORT:-10000} app:app
