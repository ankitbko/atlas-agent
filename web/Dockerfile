# Atlas web + Foundry gateway — container image for Azure Container Apps.
#
# Runs the custom Next.js server (server.mjs), which serves the UI AND the server-side gateway
# (/gateway/ws, /gateway/sessions). The gateway authenticates to Foundry with the container's
# managed identity via DefaultAzureCredential — assign the ACA app a managed identity with RBAC to
# call the target Foundry project (e.g. "Azure AI Developer" / the appropriate data-plane role).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Bring the built app + production deps.
COPY --from=build /app ./
EXPOSE 3000
CMD ["node", "server.mjs"]
