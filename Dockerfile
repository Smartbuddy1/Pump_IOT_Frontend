# Multi-stage production Dockerfile for Pump IoT Frontend
# Stage 1: Build React SPA
FROM node:24-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
ARG VITE_API_BASE_URL=/p2t-backend/api/v1
ARG VITE_SERVER_URL=/p2t-backend
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_SERVER_URL=$VITE_SERVER_URL
RUN npm run build

# Stage 2: Serve via Nginx Alpine
FROM nginx:alpine

# Copy built artifacts to Nginx html directory and link /p2t subpath
COPY --from=builder /app/dist /usr/share/nginx/html
RUN ln -sfn . /usr/share/nginx/html/p2t

# Copy custom Nginx configuration if present
COPY nginx-frontend.conf.example /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
