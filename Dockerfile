# The map engine. The Blood archive is 150 MB and comes from Blood's own releases; it is only
# downloaded again when BLOOD_VERSION or a checksum changes. Blood compiles with the system's Clang,
# so engine/build.sh with another Clang gives a file with other bytes.
FROM debian:trixie-slim AS blood
RUN apt-get update \
	&& apt-get install --yes --no-install-recommends ca-certificates clang curl lld \
	&& rm -rf /var/lib/apt/lists/*
ARG BLOOD_VERSION=0.0.28
ARG BLOOD_SHA256_X86_64=6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b
ARG BLOOD_SHA256_ARM64=657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce
RUN set -eu; \
	case "$(uname -m)" in \
		x86_64) host=linux-x86_64 sha256=$BLOOD_SHA256_X86_64 ;; \
		aarch64) host=linux-arm64 sha256=$BLOOD_SHA256_ARM64 ;; \
		*) echo "Blood has no toolchain for $(uname -m)" >&2; exit 1 ;; \
	esac; \
	curl --fail --silent --show-error --location --retry 3 --output /tmp/blood.tar.gz \
		"https://github.com/anomalyco/blood/releases/download/v$BLOOD_VERSION/blood-$BLOOD_VERSION-$host.tar.gz"; \
	echo "$sha256  /tmp/blood.tar.gz" | sha256sum --check; \
	mkdir /opt/blood; \
	tar --extract --gzip --file /tmp/blood.tar.gz --directory /opt/blood; \
	rm /tmp/blood.tar.gz

FROM blood AS engine
WORKDIR /engine
COPY engine .
# Never fetch another Blood version than the one above.
ENV BLOOD_TOOLCHAIN=local
RUN /opt/blood/blood build . --target wasm32-unknown-unknown --emit cdylib -o /engine.wasm

FROM oven/bun:1 AS packages
WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile

# Builds with Node: bun has an undici of its own, so there Vite would leave undici out of the bundle.
FROM node:22-slim AS site
WORKDIR /web
COPY --from=packages /web/node_modules node_modules
COPY web .
COPY --from=engine /engine.wasm static/map/engine.wasm
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
# adapter-node bundles everything in devDependencies, so there are no node_modules here.
COPY --from=site /web/build .
# Tells Node that the .js files are modules.
COPY web/package.json .
USER node
EXPOSE 3000
CMD ["node", "index.js"]
