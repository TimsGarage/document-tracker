# syntax=docker/dockerfile:1
FROM golang:1.27-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# CGO_ENABLED=0: the sqlite driver (glebarez/modernc) is pure Go
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/server .

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata \
 && addgroup -S appgroup && adduser -S appuser -G appgroup
WORKDIR /app
COPY --from=builder /out/server /app/server
RUN mkdir -p /data && chown -R appuser:appgroup /data /app
ENV PORT=8080 \
    DATA_DIR=/data \
    DB_DRIVER=sqlite \
    CORS_ORIGIN=* \
    TAPU_DEV_MODE=false
VOLUME ["/data"]
EXPOSE 8080
USER appuser
ENTRYPOINT ["/app/server"]
