FROM node:20-slim

WORKDIR /app

RUN apt-get update && apt-get install -y \
    chromium \
    fonts-liberation \
    fonts-noto-color-emoji \
    openssl \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

# Don't set NODE_ENV yet

COPY package*.json ./
COPY prisma ./prisma

RUN npm install

COPY . .

RUN npx prisma generate
RUN npm run build

ENV NODE_ENV=production

EXPOSE 3000

# DATABASE_URL only exists as a runtime env var on hosts like Render (never
# baked into the image at build time), so schema sync + seed have to happen
# here, not during `docker build`. `db push` fails loudly instead of
# prompting if a change would lose data — deliberately not passed
# --accept-data-loss, so a destructive schema change stops the deploy for a
# human to review via the host's shell, rather than applying automatically.
# The seed script is idempotent (upsert-based), safe to run on every boot.
# Each extra project site (DATABASE_URL_VCSC1) is its own database and gets the
# same schema sync + seed, when its URL is set.
CMD ["sh", "-c", "npx prisma db execute --file prisma/drop-old-pms.sql --schema prisma/schema.prisma && npx prisma db push --skip-generate && npx tsx prisma/migrate-group-drivers.ts && npx tsx prisma/seed.ts && if [ -n \"$DATABASE_URL_VCSC1\" ]; then export MAIN_DB=\"$DATABASE_URL\" && export DATABASE_URL=\"$DATABASE_URL_VCSC1\" && npx prisma db execute --file prisma/drop-old-pms.sql --schema prisma/schema.prisma && npx prisma db push --skip-generate && npx tsx prisma/migrate-group-drivers.ts && npx tsx prisma/seed.ts && export DATABASE_URL=\"$MAIN_DB\"; fi && npm run start"]