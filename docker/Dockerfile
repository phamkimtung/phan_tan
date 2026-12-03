# docker/Dockerfile
# Một image chứa cả 6 process; docker-compose chọn process bằng `command`.
# Mỗi service giữ đúng major Express của nó (auth/evaluate: 5, registration/sync: 4).
FROM node:20-alpine

# Vá các gói hệ điều hành đã có bản sửa lỗi bảo mật (giảm lỗi Trivy báo ở stage scan)
RUN apk upgrade --no-cache

ENV NODE_ENV=production \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

WORKDIR /app

# Code dùng chung + frontend + CA Kafka
COPY shared ./shared
COPY frontend ./frontend
COPY certs ./certs

# --- Cài dependency theo từng service -------------------------------------
# `phan-tan-system: file:..` chỉ phục vụ môi trường dev local, bỏ khi build image.
COPY auth-service/package.json ./auth-service/package.json
RUN cd auth-service \
 && npm pkg delete dependencies.phan-tan-system \
 && npm install --omit=dev --no-package-lock --no-audit --no-fund

COPY evaluate-service/package.json ./evaluate-service/package.json
RUN cd evaluate-service \
 && npm pkg delete dependencies.phan-tan-system \
 && npm install --omit=dev --no-package-lock --no-audit --no-fund

COPY registration-service/package.json ./registration-service/package.json
RUN cd registration-service \
 && npm pkg delete dependencies.phan-tan-system \
 && npm install --omit=dev --no-package-lock --no-audit --no-fund

COPY sync-service/package.json ./sync-service/package.json
RUN cd sync-service \
 && npm pkg delete dependencies.phan-tan-system \
 && npm install --omit=dev --no-package-lock --no-audit --no-fund

# shared/redis.js require('redis') -> cần bản ở /app/node_modules
RUN npm install --omit=dev --no-save --no-package-lock --no-audit --no-fund redis@4

# --- Source code (sau khi cài deps để tận dụng cache) ----------------------
COPY auth-service ./auth-service
COPY evaluate-service ./evaluate-service
COPY registration-service ./registration-service
COPY sync-service ./sync-service

# Runtime chỉ chạy `node ...` -> gỡ npm/yarn để thu nhỏ bề mặt tấn công
# (npm đi kèm image gốc thường mang theo nhiều CVE mà Trivy sẽ báo).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Không chạy dưới quyền root
USER node

EXPOSE 3000
CMD ["node", "auth-service/server.js"]
