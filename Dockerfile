FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
COPY dist ./dist
EXPOSE 3000
CMD ["node", "server.js"]

FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY server ./server
COPY public ./public
COPY dist ./dist
EXPOSE 3000
CMD ["node", "server.js"]
