FROM node:24-slim

WORKDIR /app

# 仅复制运行时必需文件（无第三方运行依赖）
COPY package.json server.mjs ./
COPY server ./server
COPY public ./public

ENV HOST=0.0.0.0
ENV PORT=4188
ENV STORAGE_DIR=/app/storage

VOLUME ["/app/storage"]
EXPOSE 4188

CMD ["node", "server.mjs"]
