FROM node:20-alpine

# Install git and docker CLI
RUN apk add --no-cache git docker-cli

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

# Expose API (3000) and Edge Proxy (8080)
EXPOSE 3000 8080

CMD ["node", "server.js"]
