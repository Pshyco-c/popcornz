FROM golang:1.26-alpine AS wp
RUN HTTP_PROXY= HTTPS_PROXY= ALL_PROXY= http_proxy= https_proxy= all_proxy= CGO_ENABLED=0 go install github.com/windtf/wireproxy/cmd/wireproxy@latest

FROM python:3.11-slim
WORKDIR /app

COPY --from=wp /go/bin/wireproxy /usr/local/bin/wireproxy
COPY requirements.txt .
RUN HTTP_PROXY= HTTPS_PROXY= ALL_PROXY= http_proxy= https_proxy= all_proxy= pip install --no-cache-dir -r requirements.txt

COPY . .
RUN sed -i 's/\r$//' start.sh && chmod +x start.sh
CMD ["./start.sh"]