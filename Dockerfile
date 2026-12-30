FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS bun-base

FROM bun-base AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY vite.config.ts tsconfig.json LICENSE ./
COPY scripts/vite-oci-license-notices.ts scripts/oci-license-references.ts scripts/oci-build-times.ts ./scripts/
COPY src/ ./src/
COPY public/ ./public/
ARG CREW_BUILD_COMMIT
ARG SOURCE_DATE_EPOCH
RUN CREW_OCI_BUNDLE_NOTICES=1 bun run build && bun run scripts/oci-build-times.ts

FROM bun-base AS production-deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

FROM mcr.microsoft.com/dotnet/runtime-deps:10.0-noble-chiseled-extra@sha256:d5e30511cfb6103e0c80c1dd6b6e011e29c9da7e6a553b57c5ce71fc03945654
WORKDIR /app
COPY --from=build /usr/local/bin/bun /usr/local/bin/bun
COPY package.json bun.lock LICENSE ./
COPY scripts/container-bunfig.toml ./bunfig.toml
COPY --from=production-deps /app/node_modules/ ./node_modules/
COPY --from=build /app/.output/ ./.output/
COPY --from=build /app/.crew-oci-notices/ /usr/share/licenses/crew/bundles/
COPY src/cli/ ./src/cli/
COPY src/server/ ./src/server/
USER 1654
ENV PORT=8080 HOST=0.0.0.0 TZ=Europe/Berlin
EXPOSE 8080
CMD ["bun", "src/cli/start-container.ts"]
