FROM node:22-alpine

# Needed by Prisma's migration engine
RUN apk add --no-cache openssl

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN npx prisma generate

USER node
EXPOSE 3003
# Apply pending migrations, then start.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node src/index.js"]
