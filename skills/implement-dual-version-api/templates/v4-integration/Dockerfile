FROM @@BASE_IMAGE@@
# @@API@@ v4 <-> v5 compatibility package (implement-dual-version-api), at the same relative
# path as in the repository (../../shared/@@COMPAT_DIR@@ from the service). Runtime files only.
COPY shared/@@COMPAT_DIR@@/package.json shared/@@COMPAT_DIR@@/index.js shared/@@COMPAT_DIR@@/compat.config.json /app/shared/@@COMPAT_DIR@@/
COPY shared/@@COMPAT_DIR@@/lib /app/shared/@@COMPAT_DIR@@/lib
COPY shared/@@COMPAT_DIR@@/rules /app/shared/@@COMPAT_DIR@@/rules
COPY shared/@@COMPAT_DIR@@/generated /app/shared/@@COMPAT_DIR@@/generated
WORKDIR /app/@@SERVICE_DIR@@/implementation
COPY @@SERVICE_DIR@@/implementation/package*.json ./
RUN npm install
COPY @@SERVICE_DIR@@/implementation ./
EXPOSE 8080
CMD ["node", "index.js"]
