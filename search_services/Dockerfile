FROM node:22-alpine

# Needed by Prisma's migration engine
RUN apk add --no-cache openssl

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN npx prisma generate

USER node
EXPOSE 3002
# Apply pending migrations and demo data, then start.
CMD ["sh", "-c", "npx prisma migrate deploy && node prisma/seed.js && exec node src/index.js"]
