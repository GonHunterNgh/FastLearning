# Multi-stage Dockerfile for QuizFast (Hugging Face Spaces compatible)

# Stage 1: Build React Frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
COPY shared/ /app/shared/
RUN npm run build

# Stage 2: Python Backend with Frontend static files
FROM python:3.12-slim
WORKDIR /app

# Install system dependencies (build-essential for psycopg2/cffi if needed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies and Playwright Chromium browser
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && playwright install chromium --with-deps || playwright install chromium

# Copy backend source code
COPY backend/ ./backend/
COPY shared/ ./shared/

# Copy built frontend assets
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

# Create cache and data directories with permissions
RUN mkdir -p /app/backend/cache/audio /app/backend/data && chmod -R 777 /app/backend/cache /app/backend/data

# Hugging Face Spaces runs on port 7860 by default
ENV PORT=7860
EXPOSE 7860

# Run FastAPI serving API and static frontend
CMD ["uvicorn", "main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "7860"]
