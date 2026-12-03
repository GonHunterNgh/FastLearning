# Multi-stage Dockerfile for QuizFast (Hugging Face Spaces compatible)

# Stage 1: Build React Frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip

COPY frontend/package.json frontend/package-lock.json frontend/.npmrc ./
RUN npm ci

COPY frontend/ ./
COPY shared/ /app/shared/
RUN npm run build

# Stage 2: Python Backend with Frontend static files
FROM python:3.12-slim
WORKDIR /app

# Create unprivileged user (UID 1000 for Hugging Face Spaces compatibility)
RUN useradd -m -u 1000 appuser

# Configure Playwright browser path to shared directory accessible across users
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Install system dependencies (build-essential for psycopg2/cffi if needed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies and Playwright Chromium browser
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && (playwright install chromium --with-deps || playwright install chromium) \
    && chmod -R 755 /ms-playwright

# Copy backend source code (strip any stray local env/db/cache artifacts defensively)
COPY backend/ ./backend/
COPY shared/ ./shared/
RUN rm -rf /app/backend/.env* /app/backend/cache/* /app/backend/venv /app/backend/.venv \
    && find /app/backend/data -mindepth 1 -maxdepth 1 ! -name 'library_seed' -exec rm -rf {} +

# Copy built frontend assets
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

# Pre-create writable cache and data directories owned by appuser (avoid world-writable)
# config.AUDIO_CACHE_DIR defaults to /app/cache/audio; backend/data hosts SQLite fallback
RUN mkdir -p /app/cache/audio /app/backend/cache/audio /app/backend/data \
    && chown -R appuser:appuser /app/cache /app/backend/cache /app/backend/data \
    && chmod -R 755 /app/cache /app/backend/cache /app/backend/data

# Switch to unprivileged appuser (HF Spaces runs as UID 1000)
USER appuser

# Hugging Face Spaces runs on port 7860 by default
ENV PORT=7860
EXPOSE 7860

# Container healthcheck targeting actual CMD port 7860 via verified /api/health endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:7860/api/health || exit 1

# Run FastAPI serving API and static frontend
CMD ["uvicorn", "main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "7860"]
