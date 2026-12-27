FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY vite.config.ts tsconfig.json ./
COPY src/ ./src/
COPY public/ ./public/
RUN bun run build

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643
WORKDIR /app
COPY --chown=bun:bun package.json bun.lock LICENSE ./
RUN bun install --production --frozen-lockfile
COPY --from=build --chown=bun:bun /app/.output/ ./.output/
COPY --chown=bun:bun src/cli/ ./src/cli/
COPY --chown=bun:bun src/server/ ./src/server/
USER bun
ENV PORT=8080 HOST=0.0.0.0 TZ=Europe/Berlin
EXPOSE 8080
CMD ["sh", "-c", "bun run migrate && exec bun .output/server/index.mjs"]
