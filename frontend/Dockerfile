# syntax=docker/dockerfile:1
FROM node:26-alpine AS builder
WORKDIR /app
# @timsgarage/svelte-auth comes from GitHub Packages; CI/local builds pass
# NPM_TOKEN (read:packages) as the npm_token build secret (see Makefile).
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=secret,id=npm_token,required=false \
    sh -c 'if [ -f /run/secrets/npm_token ]; then \
      echo "//npm.pkg.github.com/:_authToken=$(cat /run/secrets/npm_token)" >> .npmrc; \
    fi' \
    && npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:26-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    API_URL=http://localhost:8080 \
    TAPU_ISSUER_URL= \
    TAPU_CLIENT_ID=documentos-spa \
    TAPU_AUDIENCE=documentos-api
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=secret,id=npm_token,required=false \
    sh -c 'if [ -f /run/secrets/npm_token ]; then \
      echo "//npm.pkg.github.com/:_authToken=$(cat /run/secrets/npm_token)" >> .npmrc; \
    fi' \
    && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=builder /app/build ./build
EXPOSE 3000
CMD ["node", "build"]
