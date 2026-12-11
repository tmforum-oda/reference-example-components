# @@API@@ v5 API (implement-dual-version-api). Build context: source/@@COMPONENT_DIR@@
FROM node:22-alpine

# @@COMPAT_BEGIN@@
# The v4 <-> v5 compatibility package, at the same relative path as in the repository
# (../../shared/@@COMPAT_PACKAGE@@ from the service). Runtime files only.
COPY shared/@@COMPAT_PACKAGE@@/package.json shared/@@COMPAT_PACKAGE@@/index.js shared/@@COMPAT_PACKAGE@@/compat.config.json /app/shared/@@COMPAT_PACKAGE@@/
COPY shared/@@COMPAT_PACKAGE@@/lib /app/shared/@@COMPAT_PACKAGE@@/lib
COPY shared/@@COMPAT_PACKAGE@@/rules /app/shared/@@COMPAT_PACKAGE@@/rules
COPY shared/@@COMPAT_PACKAGE@@/generated /app/shared/@@COMPAT_PACKAGE@@/generated
# @@COMPAT_END@@

WORKDIR /app/@@SERVICE_DIR@@/implementation
COPY @@SERVICE_DIR@@/implementation/package*.json ./
RUN npm ci --omit=dev
COPY @@SERVICE_DIR@@/implementation/app.js @@SERVICE_DIR@@/implementation/index.js @@SERVICE_DIR@@/implementation/service.config.json ./
COPY @@SERVICE_DIR@@/implementation/api ./api
COPY @@SERVICE_DIR@@/implementation/handlers ./handlers
COPY @@SERVICE_DIR@@/implementation/utils ./utils

ENV NODE_ENV=production
EXPOSE 8080
USER node
CMD ["node", "index.js"]
