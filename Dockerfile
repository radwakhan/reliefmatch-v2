# ── Stage 1: Build compiled React + Vite frontend (same-origin API & WSS) ──
FROM node:20-alpine AS frontend-builder

WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
# Leave VITE_API_BASE_URL / VITE_WS_BASE_URL empty so production uses same-origin HTTPS & WSS
RUN npm run build


# ── Stage 2: FastAPI + Robotics + ML + RAG Python Runtime ───────────────────
FROM python:3.12-slim AS runtime

ARG PRELOAD_RAG_MODEL=true

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    RELIEF_ENV=production \
    HF_HOME=/app/.cache/huggingface \
    TORCH_HOME=/app/.cache/torch \
    MPLCONFIGDIR=/app/.cache/matplotlib

WORKDIR /app

# OpenMP runtime for faiss-cpu + curl for container HEALTHCHECK
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Non-root user compatible with Hugging Face Spaces (uid 1000)
RUN useradd -m -u 1000 appuser

# Install CPU-only PyTorch first to avoid multi-GB CUDA GPU wheels, then remaining deps
COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
    && pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt

# Copy backend, robotics, ML models, RAG pipeline, PDFs, and root intelligence modules
COPY backend/ ./backend/
COPY robotics/ ./robotics/
COPY ml/ ./ml/
COPY rag/ ./rag/
COPY documents/ ./documents/
COPY vector_index/ ./vector_index/
COPY priority_classifier.py smart_priority.py resource_matcher.py ./
COPY uipath_incoming_emergencies.csv HumAID_sample_50.csv ./

# Copy compiled React frontend bundle served by FastAPI
COPY --from=frontend-builder /build/frontend/dist ./frontend/dist

# Prepare writable non-root cache & runtime directories
RUN mkdir -p /app/.cache/huggingface /app/.cache/torch /app/.cache/matplotlib /app/data \
    && chown -R appuser:appuser /app

USER appuser

# Pre-warm sentence-transformers model into appuser cache to prevent slow runtime first-query
RUN if [ "$PRELOAD_RAG_MODEL" = "true" ]; then \
      python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')"; \
    fi

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT:-7860}/api/health || exit 1

# Single Uvicorn worker preserves authoritative in-memory Robotics Simulation state
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-7860} --workers 1 --proxy-headers --forwarded-allow-ips='*'"]
