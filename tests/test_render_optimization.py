"""Regression tests for Render/ONNX optimization, zero ML warnings, and pandas-free CSV routes."""

from __future__ import annotations

import sys
import warnings
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import app
from backend.real_ops.rate_limit import is_production_env


def test_ml_classifier_loads_without_deprecation_warnings(monkeypatch):
    from ml import ml_engine

    monkeypatch.setattr(ml_engine, "_model", None)
    with warnings.catch_warnings(record=True) as captured:
        warnings.simplefilter("always", DeprecationWarning)
        model = ml_engine.load_model()
        assert model is not None
        out = ml_engine.classify_request("Three people critically injured near bridge collapse.")
        assert out["category"]
        assert 0.0 <= out["confidence"] <= 1.0

    dep_msgs = [str(w.message) for w in captured if issubclass(w.category, DeprecationWarning)]
    assert not dep_msgs, f"Unexpected DeprecationWarnings during ML load: {dep_msgs}"


def test_render_env_enables_production_mode(monkeypatch):
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delenv("RELIEF_ENV", raising=False)
    monkeypatch.delenv("ENV", raising=False)
    monkeypatch.delenv("SPACE_ID", raising=False)
    monkeypatch.setenv("RENDER", "true")
    assert is_production_env() is True


def test_humaid_sample_and_batch_csv_work_without_pandas_side_effects(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("REAL_OPS_DB_PATH", str(tmp_path / "csv_opt_test.db"))
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")

    with TestClient(app) as client:
        login = client.post(
            "/api/real/auth/login",
            json={"username": "operator1", "password": "ReliefOps@2026"},
        )
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        sample_res = client.get("/api/emergencies/classify-sample", headers=headers)
        assert sample_res.status_code == 200
        sample_data = sample_res.json()
        assert sample_data["available"] is True
        assert sample_data["total"] == 300
        assert sample_data["has_labels"] is True
        assert len(sample_data["confusion_matrix"]) > 0
        assert len(sample_data["category_distribution"]) > 0

        csv_bytes = (
            b"tweet_text,class_label,event\n"
            b"Victims injured and needing immediate medical aid,injured_or_dead_people,flood\n"
            b"Families displaced need drinking water urgently,requests_or_urgent_needs,flood\n"
        )
        batch_res = client.post(
            "/api/emergencies/classify-batch-csv",
            headers=headers,
            files={"file": ("batch.csv", csv_bytes, "text/csv")},
        )
        assert batch_res.status_code == 200
        batch_data = batch_res.json()
        assert batch_data["available"] is True
        assert batch_data["total"] == 2
        assert batch_data["accuracy"] is not None
        assert len(batch_data["confusion_labels"]) >= 1


def test_onnx_vector_store_initializes_without_importing_torch():
    from rag.onnx_embedder import OnnxMiniLMEmbedder
    from rag.vector_store import VectorStore

    had_torch = "torch" in sys.modules
    had_st = "sentence_transformers" in sys.modules

    store = VectorStore()
    store.load_or_build()
    embedder = store._get_embedder()
    assert isinstance(embedder, OnnxMiniLMEmbedder)

    hits = store.search("emergency water supply minimum standards", top_k=3)
    assert len(hits) == 3
    assert all(0.0 <= h["score"] <= 1.05 and h["source"].endswith(".pdf") and h["page"] >= 1 for h in hits)
    if not had_torch:
        assert "torch" not in sys.modules
    if not had_st:
        assert "sentence_transformers" not in sys.modules
