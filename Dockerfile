FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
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

FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b
WORKDIR /app
RUN apk upgrade --no-cache --logfile=no && apk add --no-cache --logfile=no tzdata
COPY --chown=bun:bun package.json bun.lock LICENSE ./
RUN bun install --production --frozen-lockfile
COPY --from=build --chown=bun:bun /app/.output/ ./.output/
COPY --from=build /app/.crew-oci-notices/ /usr/share/licenses/crew/bundles/
COPY --chown=bun:bun src/cli/ ./src/cli/
COPY --chown=bun:bun src/server/ ./src/server/
USER bun
ENV PORT=8080 HOST=0.0.0.0 TZ=Europe/Berlin
EXPOSE 8080
CMD ["sh", "-c", "bun run migrate && exec bun .output/server/index.mjs"]
