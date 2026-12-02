FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV GSM_SKIP_ELECTRON_REBUILD=1
ENV GSM_WEB=1
ENV APP_MODE=remote
COPY package.json package-lock.json ./
COPY server ./server
COPY client ./client
COPY build ./build
RUN npm ci && npm run build:client
EXPOSE 6828
CMD ["node", "server/src/index.js"]
