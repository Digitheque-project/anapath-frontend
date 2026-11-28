# ---------- Builder ----------
FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Les variables NEXT_PUBLIC_* sont figées au build. Passe-les en build args si besoin :
#   docker build --build-arg NEXT_PUBLIC_LOGIN_URL=... .
# NEXT_PUBLIC_GATEWAY_URL : passerelle du CHU (le backend Anapath est joint par
# elle, routes /anapath/api) ; NEXT_PUBLIC_LOGIN_URL : portail de connexion.
# Dictée vocale hors ligne (serveur du CHU) ; vide = reconnaissance du navigateur.
ARG NEXT_PUBLIC_DICTEE_URL
ENV NEXT_PUBLIC_DICTEE_URL=$NEXT_PUBLIC_DICTEE_URL
ARG NEXT_PUBLIC_GATEWAY_URL
ARG NEXT_PUBLIC_LOGIN_URL
ARG NEXT_PUBLIC_WS_URL
ENV NEXT_PUBLIC_GATEWAY_URL=$NEXT_PUBLIC_GATEWAY_URL \
    NEXT_PUBLIC_LOGIN_URL=$NEXT_PUBLIC_LOGIN_URL \
    NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL

RUN npm run build

# ---------- Runtime ----------
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# `next start` écoute sur $PORT : l'hébergeur (Render : 10000) l'impose, 3031 sinon.
ENV PORT=3031

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.ts ./next.config.ts

EXPOSE 3031
CMD ["npm", "run", "start"]
