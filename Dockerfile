FROM docker.io/tailscale/tailscale:stable AS ts

FROM python:3.11-slim
WORKDIR /app

COPY --from=ts /usr/local/bin/tailscaled /usr/local/bin/tailscale /usr/local/bin/
COPY requirements.txt .
RUN HTTP_PROXY= HTTPS_PROXY= ALL_PROXY= http_proxy= https_proxy= all_proxy= pip install --no-cache-dir -r requirements.txt

COPY . .
RUN sed -i 's/\r$//' start.sh && chmod +x start.sh
CMD ["./start.sh"]