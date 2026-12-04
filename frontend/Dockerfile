# syntax=docker/dockerfile:1
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# @timsgarage/svelte-auth comes from GitHub Packages; provide a read:packages
# token at build time, e.g. buildkit secret mounted at /run/secrets/npm_token
# with //npm.pkg.github.com/:_authToken in .npmrc, or use a pre-authenticated base image.
RUN npm ci --no-audit --no-fund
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
COPY --from=build /app/build ./build
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
EXPOSE 3000
CMD ["node", "build"]
