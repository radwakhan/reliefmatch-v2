# ReliefMatch V2 — Free-Tier Cloud Deployment Guide (Render 512 MB Docker / Hugging Face Spaces + Neon PostgreSQL)

> **Academic Prototype Notice**: ReliefMatch is an academic disaster relief coordination prototype, **not** a certified public emergency dispatch service. Do not rely on it for life-safety operations without local emergency authorities.

---

## 1. Architecture Overview

- **Compute & Frontend/Backend Serving**:
  - **Render Free Web Service (Docker)**: 512 MB RAM / 0.1 CPU (free, no credit card, serves HTTPS and WSS automatically on Render's injected `$PORT`).
  - **Alternative — Hugging Face Docker Space**: CPU Basic (2 vCPU, 16 GB RAM — free, port `7860`).
- **Persistent Database**: Neon Serverless PostgreSQL (Free Tier — 0.5 GB storage, branching for `testing` vs `production`).
- **LLM Synthesis (Optional)**: Groq API free tier (`GROQ_API_KEY`); if omitted or unavailable, Knowledge Assistant automatically falls back to FAISS PDF passage retrieval.
- **Map & Road Routing**: MapLibre GL JS (CARTO Dark / OSM / Satellite public tiles) + public OpenStreetMap OSRM (`router.project-osrm.org`, with geodesic fallback and closure disclaimer).

### Memory Optimization for 512 MB Containers
- Production runtime uses `requirements-render.txt`, removing `torch`, `sentence-transformers`, `transformers`, `pandas`, and `streamlit`.
- RAG semantic retrieval runs on **`OnnxMiniLMEmbedder`** (`onnxruntime` + `tokenizers` + quantized `onnx/model_quint8_avx2.onnx` / ARM64 equivalent, ~23 MB weights) with 1 thread and CPU memory arena disabled, preserving 384-dim L2-normalized FAISS compatibility (`vector_index/`).
- Backend CSV parsing (`import-csv`, `classify-sample`, `classify-batch-csv`) uses Python's standard `csv` module instead of eager `pandas` imports, and concurrency semaphores cap simultaneous heavy AI requests.
- **Caveat**: Windows working-set RAM is not identical to Linux container cgroup RSS (`docker` CLI is not available on this host for local Linux container profiling). Keep `RELIEF_ONNX_MODEL_FILE` unset for default INT8 (`~23 MB`), or set `RELIEF_ONNX_MODEL_FILE=onnx/model.onnx` on higher-RAM hosts if exact FP32 scoring is preferred.

---

## 2. Neon PostgreSQL Setup

1. Create two isolated Neon branches:
   - **`testing`** (for CI / automated integration verification via `TEST_POSTGRES_URL`)
   - **`production`** (for the live Hugging Face Space)
2. Copy the **production** pooled or direct PostgreSQL connection string (`postgresql://...?sslmode=require`).
3. **Do NOT upload local SQLite operational records (`users`, `emergency_requests`, GPS logs) to production.**
   - FastAPI runs `backend/real_ops/migrations/postgres/001_initial_schema.sql` automatically on startup and seeds only the baseline supply centres/stock if empty.
   - If you ever want to copy supply centres and depot stock from a local SQLite database:
     ```bash
     python -m backend.real_ops.migrate_sqlite_to_pg --sqlite data/real_ops.db --dry-run
     python -m backend.real_ops.migrate_sqlite_to_pg --sqlite data/real_ops.db --target-url "$DATABASE_URL"
     ```

---

## 3. Required Environment Variables & Hugging Face Secrets

Generate a strong signing key locally:
```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

Configure these in **Hugging Face Space → Settings → Variables and Secrets**:

| Variable | Type | Required | Description |
|---|---|---|---|
| `DATABASE_URL` | Secret | **Yes** | Neon `production` branch URL (`postgresql://...?sslmode=require`) |
| `RELIEF_AUTH_SECRET` | Secret | **Yes** | Random >= 32-char secret (startup fails fast if missing or placeholder) |
| `GROQ_API_KEY` | Secret | Recommended | Groq API key for Knowledge Assistant LLM answers |
| `RELIEF_BOOTSTRAP_OPERATOR_USER` | Secret | Initial setup | Initial operator username (created cleanly if missing) |
| `RELIEF_BOOTSTRAP_OPERATOR_PASSWORD` | Secret | Initial setup | Strong initial operator password (rotate or unset after setup) |
| `RELIEF_ENV` | Variable | **Yes** (`production`) | Enforces prod secret validation, HSTS, strict CORS, and blocks demo seeding |
| `RELIEF_SEED_DEMO_ACCOUNTS` | Variable | Must be `false`/unset | Public demo passwords are disabled automatically in production |
| `FORWARDED_ALLOW_IPS` | Variable | Optional (default CIDRs) | Trusted proxy CIDRs for `--proxy-headers` (`127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10`); never use `*` publicly |
| `DB_POOL_MIN_SIZE` / `DB_POOL_MAX_IDLE` | Variable | `0` / `120` | Pool tuning for Neon Free autosuspend (`min_size=0` avoids idle stale connections; `check_connection` discards closed links before checkout) |
| `PORT` | Variable | Render auto / `7860` | Render injects `PORT` dynamically (e.g. `10000`); HF Spaces defaults to `7860` |

---

## 4. Render Free Docker Deployment Steps

1. Verify `git status` excludes `.env`, `frontend/certs/`, and `data/*.db`, and push `reliefmatch-production`.
2. In **Render Dashboard → New → Web Service**:
   - Connect your GitHub repository (`reliefmatch-production` branch) and choose **Runtime: Docker**.
   - Select the **Free** instance type (512 MB RAM; no credit card required).
   - Health Check Path: `/api/health`.
3. Add the **Environment Variables** from Section 3 (`DATABASE_URL`, `RELIEF_AUTH_SECRET`, `RELIEF_ENV=production`, `RELIEF_BOOTSTRAP_OPERATOR_USER`, `RELIEF_BOOTSTRAP_OPERATOR_PASSWORD`, and optional `GROQ_API_KEY`). Render also sets `RENDER=true` and `PORT` automatically.
4. Deploy and verify `https://<your-service>.onrender.com/api/health` returns `"database_backend": "postgresql"`.

> **Free-Tier Sleep, Cold Starts & In-Memory Simulation**: Render Free services spin down after ~15 minutes of inactivity. First wake takes ~10–30 seconds (the React `dist/` bundle and ~23 MB quantized ONNX model are pre-baked inside the Docker image). Real Operations emergencies, missions, inventory, GPS updates, and audit logs persist across restarts in **Neon PostgreSQL**, whereas the in-memory Robotics Simulation resets to tick `0` (single Uvicorn worker `--workers 1` keeps simulation state consistent).

## 5. Alternative: Hugging Face Docker Space Deployment Steps

1. Push the clean `reliefmatch-production` branch (verify `git status` excludes `.env`, `frontend/certs/`, and `data/*.db`).
2. Create a new **Space** on Hugging Face:
   - SDK: **Docker** (Blank / Dockerfile)
   - Hardware: **CPU Basic (Free)**
3. Add the **Secrets & Variables** from Section 3 **before** the first boot so `RELIEF_AUTH_SECRET` and `DATABASE_URL` are present at startup.
4. Once built, verify health at:
   `https://<your-space>.hf.space/api/health`
   Expected response:
   ```json
   {
     "status": "ok",
     "service": "ReliefMatch Command Center API",
     "database_backend": "postgresql"
   }
   ```
5. Sign in at `https://<your-space>.hf.space/operator/login` using your bootstrapped operator credentials, register Rescue Teams & issued team logins under **Teams & Resources**, and share `/report` and `/team/login` with citizens/responders over trusted Space HTTPS (no manual mkcert certificate installation needed).

---

## 5. Free-Tier Sleep, Restart & Recovery Behavior

- **Sleep / Cold Start**: Hugging Face CPU Basic Spaces sleep after ~48 hours of inactivity. Next request triggers cold start (~5–15 seconds because React `dist/` and `sentence-transformers` weights are pre-baked inside the Docker image).
- **Persistence**: Real Operations records (emergencies, missions, inventory, GPS updates, audit logs) survive restarts cleanly in **Neon PostgreSQL**. In-memory Robotics Simulation resets to tick `0` on container restart (and `--workers 1` guarantees single authoritative simulation state).
- **Neon Branch Recovery**: If schema or data corruption occurs, restore or reset via Neon point-in-time branch restore without touching local SQLite.
