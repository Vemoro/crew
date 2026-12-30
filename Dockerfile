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
RUN bun install --production --frozen-lockfile --omit=optional
RUN --mount=from=build,source=/app/.output,target=/compiled \
    test -z "$(find node_modules /compiled -type f \( -name 'rolldown-binding.*.node' -o -name 'lightningcss.*.node' \) -print)"

FROM mcr.microsoft.com/dotnet/runtime-deps:10.0-noble-chiseled-extra@sha256:d5e30511cfb6103e0c80c1dd6b6e011e29c9da7e6a553b57c5ce71fc03945654 AS chiseled-base

FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09 AS shell-source
COPY --from=chiseled-base /var/lib/dpkg/status /shell/var/lib/dpkg/status
RUN set -eu; \
    install -D /usr/bin/dash /shell/usr/bin/dash; \
    install -Dm644 /usr/share/doc/dash/copyright /shell/usr/share/doc/dash/copyright; \
    ln -s dash /shell/usr/bin/sh; \
    { printf '\n\n'; dpkg-query -s dash; } >> /shell/var/lib/dpkg/status

FROM chiseled-base
WORKDIR /app
COPY --from=bun-base /usr/local/bin/bun /usr/local/bin/bun
COPY --from=shell-source /shell/ /
COPY --from=shell-source /usr/share/common-licenses/ /usr/share/common-licenses/
COPY licenses/oci/icu-74.2.LICENSE /usr/share/licenses/crew/icu-74.2.LICENSE
COPY package.json bun.lock LICENSE ./
COPY --from=production-deps /app/node_modules/ ./node_modules/
COPY --from=build /app/.output/ ./.output/
COPY --from=build /app/.crew-oci-notices/ /usr/share/licenses/crew/bundles/
COPY src/cli/ ./src/cli/
COPY src/server/ ./src/server/
USER 1654
ENV PORT=8080 HOST=0.0.0.0 TZ=Europe/Berlin
EXPOSE 8080
CMD ["sh", "-c", "bun run migrate && exec bun .output/server/index.mjs"]
