# Runs the map script, see the data service in ../compose.yaml. The script and its files aren't
# in the image but come from the project folder. Only its packages are here, one folder higher,
# where Node looks when the project folder has none.
FROM oven/bun:1 AS packages
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:22-slim
COPY --from=packages /app/node_modules /app/node_modules
WORKDIR /app/data
