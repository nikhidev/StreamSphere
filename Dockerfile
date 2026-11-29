FROM node:22-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && mkdir -p /data/media && chown node:node /data/media
USER node
EXPOSE 4468
CMD ["npm","start"]
