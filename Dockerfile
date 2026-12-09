FROM oven/bun:1.3.6

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

COPY --chown=bun:bun tsconfig.json seyfert.config.mjs drizzle.config.ts ./
COPY --chown=bun:bun src ./src
COPY --chown=bun:bun assets ./assets

RUN chown -R bun:bun /app

ENV NODE_ENV=production
ENV RUN_MIGRATIONS=true

USER bun

CMD ["bun", "src/index.ts"]
