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
    HF_HUB_DISABLE_TELEMETRY=1 \
    TOKENIZERS_PARALLELISM=false \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    MALLOC_ARENA_MAX=2 \
    FORWARDED_ALLOW_IPS="127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10"

WORKDIR /app

# OpenMP runtime for faiss-cpu + curl for container HEALTHCHECK
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Non-root user compatible with Render and Hugging Face Spaces (uid 1000)
RUN useradd -m -u 1000 appuser

# Install lightweight CPU production dependencies (ONNX Runtime RAG; no PyTorch/CUDA/Streamlit/pandas)
COPY requirements-render.txt ./requirements-render.txt
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements-render.txt

# Copy only Git-tracked runtime modules, trained ML model, PDFs, and sample data
COPY backend/ ./backend/
COPY robotics/ ./robotics/
COPY ml/ ./ml/
COPY rag/ ./rag/
COPY documents/ ./documents/
COPY priority_classifier.py smart_priority.py resource_matcher.py ./
COPY uipath_incoming_emergencies.csv ./

# Copy compiled React frontend bundle served by FastAPI
COPY --from=frontend-builder /build/frontend/dist ./frontend/dist

# Prepare writable non-root cache, FAISS index, and runtime directories
RUN mkdir -p /app/.cache/huggingface /app/data /app/vector_index \
    && chown -R appuser:appuser /app

USER appuser

# Pre-warm ONNX MiniLM weights (~23 MB) and build compatible FAISS index from documents/*.pdf
RUN if [ "$PRELOAD_RAG_MODEL" = "true" ]; then \
      python -c "from rag.vector_store import VectorStore; VectorStore().load_or_build()" \
      && chmod -R u+rwX,go+rX /app/.cache/huggingface /app/vector_index; \
    fi

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT:-7860}/api/health || exit 1

# Single Uvicorn worker preserves authoritative in-memory Robotics Simulation state;
# restrict proxy trust to internal/platform proxy CIDRs instead of '*'.
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-7860} --workers 1 --proxy-headers --forwarded-allow-ips=\"${FORWARDED_ALLOW_IPS:-127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10}\""]
