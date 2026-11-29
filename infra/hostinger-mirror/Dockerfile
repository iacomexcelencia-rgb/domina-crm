FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY workers ./workers
COPY src ./src

RUN MIRROR_BOOT_CHECK=1 npm run mirror:start \
  && groupadd --system --gid 10001 domina \
  && useradd --system --uid 10001 --gid domina --home-dir /app domina \
  && chown -R domina:domina /app

USER domina
CMD ["npm", "run", "mirror:start"]
