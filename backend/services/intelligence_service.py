"""Backend wrappers for priority_classifier, smart_priority, HumAID ML, and RAG."""

from __future__ import annotations

import csv
import io
import os
import threading
from collections import Counter
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

from dotenv import load_dotenv

from smart_priority import assess_request, classify_batch, ml_status, pretty_category

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
ENV_PATH = PROJECT_ROOT / ".env"
SAMPLE_TWEETS_PATH = PROJECT_ROOT / "ml" / "data" / "humaid_sample.csv"
UIPATH_SAMPLE_PATH = PROJECT_ROOT / "uipath_incoming_emergencies.csv"

load_dotenv(ENV_PATH, override=True)

_rag_engine_instance = None
_rag_init_error: Optional[str] = None
_rag_init_lock = threading.Lock()
_rag_query_semaphore = threading.BoundedSemaphore(2)
_ml_batch_semaphore = threading.BoundedSemaphore(1)


def get_ml_service_status() -> dict[str, Any]:
    ready, message = ml_status()
    return {"available": ready, "message": message}


def assess_emergency_priority(
    emergency: str,
    description: str,
    resource: str,
    quantity: int,
) -> dict[str, Any]:
    return assess_request(emergency, description, resource, quantity)


def classify_single_message(message: str) -> dict[str, Any]:
    ready, reason = ml_status()
    if not ready:
        return {"available": False, "message": reason, "result": None}
    try:
        res = classify_batch([message])[0]
        return {"available": True, "message": "OK", "result": res}
    except Exception as exc:
        return {"available": False, "message": str(exc), "result": None}


def _is_nonempty(val: Any) -> bool:
    if val is None:
        return False
    if isinstance(val, float) and val != val:  # NaN check without pandas/math
        return False
    return str(val).strip() != "" and str(val).strip().lower() != "nan"


def classify_messages_records(
    records: Sequence[Mapping[str, Any]],
    *,
    columns: Optional[set[str]] = None,
    max_rows: int = 1000,
) -> dict[str, Any]:
    ready, reason = ml_status()
    if not ready:
        return {"available": False, "message": reason}

    col_set = set(columns) if columns is not None else (set(records[0].keys()) if records else set())
    if "tweet_text" not in col_set:
        raise ValueError("CSV must contain a 'tweet_text' column.")

    clean_rows = [r for r in records if _is_nonempty(r.get("tweet_text"))]
    truncated = len(clean_rows) > max_rows
    if truncated:
        clean_rows = clean_rows[:max_rows]

    with _ml_batch_semaphore:
        preds = classify_batch([str(r["tweet_text"]) for r in clean_rows])

    has_labels = "class_label" in col_set
    has_event = "event" in col_set

    rows = []
    category_counts: dict[str, int] = {}
    confusion_counts: Counter[tuple[str, str]] = Counter()
    human_labels_seen: set[str] = set()
    ai_labels_seen: set[str] = set()
    confident_total = 0
    confident_correct = 0
    flagged_total = 0
    flagged_correct = 0
    total_correct = 0

    for row, pred in zip(clean_rows, preds):
        ai_label = pred["label"]
        category_counts[ai_label] = category_counts.get(ai_label, 0) + 1
        raw_lbl = row.get("class_label") if has_labels else None
        human_label = pretty_category(raw_lbl) if _is_nonempty(raw_lbl) else None
        correct = (human_label == ai_label) if human_label else None
        if correct is True:
            total_correct += 1
        if pred["requires_review"]:
            flagged_total += 1
            if correct is True:
                flagged_correct += 1
        else:
            confident_total += 1
            if correct is True:
                confident_correct += 1

        if has_labels and human_label is not None:
            human_labels_seen.add(human_label)
            ai_labels_seen.add(ai_label)
            confusion_counts[(human_label, ai_label)] += 1

        raw_evt = row.get("event") if has_event else None
        rows.append(
            {
                "tweet": str(row["tweet_text"]),
                "event": str(raw_evt) if _is_nonempty(raw_evt) else "",
                "human_label": human_label,
                "ai_category": ai_label,
                "confidence": round(float(pred["confidence"]), 4),
                "requires_review": bool(pred["requires_review"]),
                "ml_priority": pred["ml_priority"],
                "correct": correct,
            }
        )

    confusion = []
    labels = sorted(human_labels_seen | ai_labels_seen) if has_labels and rows else []
    if labels:
        for h_lbl in labels:
            for a_lbl in labels:
                confusion.append(
                    {
                        "human_label": h_lbl,
                        "ai_category": a_lbl,
                        "count": int(confusion_counts.get((h_lbl, a_lbl), 0)),
                    }
                )

    total = len(rows)
    return {
        "available": True,
        "total": total,
        "truncated": truncated,
        "has_labels": has_labels,
        "flagged_rate": round((flagged_total / total) * 100.0, 2) if total else 0.0,
        "accuracy": round((total_correct / total) * 100.0, 2) if has_labels and total else None,
        "confident_accuracy": (
            round((confident_correct / confident_total) * 100.0, 2)
            if has_labels and confident_total
            else None
        ),
        "flagged_accuracy": (
            round((flagged_correct / flagged_total) * 100.0, 2)
            if has_labels and flagged_total
            else None
        ),
        "category_distribution": [
            {"category": k, "count": v}
            for k, v in sorted(category_counts.items(), key=lambda x: -x[1])
        ],
        "confusion_labels": labels,
        "confusion_matrix": confusion,
        "rows": rows,
    }


def classify_messages_dataframe(df: Any, max_rows: int = 1000) -> dict[str, Any]:
    cols = {str(c) for c in df.columns}
    records = df.to_dict(orient="records")
    return classify_messages_records(records, columns=cols, max_rows=max_rows)


def classify_messages_csv_bytes(raw: bytes, max_rows: int = 1000) -> dict[str, Any]:
    text = raw.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text, newline=""))
    cols = {c for c in (reader.fieldnames or []) if c is not None}
    records = list(reader)
    return classify_messages_records(records, columns=cols, max_rows=max_rows)


def classify_sample_dataset() -> dict[str, Any]:
    if not SAMPLE_TWEETS_PATH.exists():
        raise FileNotFoundError(f"Sample dataset not found at {SAMPLE_TWEETS_PATH}")
    return classify_messages_csv_bytes(SAMPLE_TWEETS_PATH.read_bytes())


def load_uipath_sample_rows() -> list[dict[str, Any]]:
    if not UIPATH_SAMPLE_PATH.exists():
        raise FileNotFoundError("uipath_incoming_emergencies.csv not found.")
    with UIPATH_SAMPLE_PATH.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def get_knowledge_status() -> dict[str, Any]:
    """Safely report whether root .env and GROQ_API_KEY are configured without exposing secrets."""
    load_dotenv(ENV_PATH, override=True)
    groq_configured = bool(os.getenv("GROQ_API_KEY", "").strip())
    model_name = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
    return {
        "env_file_exists": ENV_PATH.exists(),
        "groq_configured": groq_configured,
        "model": model_name,
    }


def ask_knowledge_assistant(question: str, top_k: int = 5) -> dict[str, Any]:
    global _rag_engine_instance, _rag_init_error

    load_dotenv(ENV_PATH, override=True)

    if _rag_engine_instance is None and _rag_init_error is None:
        with _rag_init_lock:
            if _rag_engine_instance is None and _rag_init_error is None:
                try:
                    from rag.rag_engine import RAGEngine

                    _rag_engine_instance = RAGEngine().prepare()
                except Exception as exc:
                    _rag_init_error = f"{type(exc).__name__}"

    if _rag_engine_instance is None:
        return {
            "available": False,
            "answer": (
                "The PDF Knowledge Assistant dependencies or vector index could not be initialized "
                f"in this Python environment ({_rag_init_error})."
            ),
            "sources": [],
            "passages": [],
            "used_llm": False,
            "notice": _rag_init_error,
        }

    # If .env was updated after initial client check, allow RAGEngine to pick up the key
    if _rag_engine_instance._client is None and os.getenv("GROQ_API_KEY", "").strip():
        _rag_engine_instance.model = os.getenv("GROQ_MODEL", _rag_engine_instance.model)

    with _rag_query_semaphore:
        result = _rag_engine_instance.ask(question.strip(), top_k=top_k)
    return {
        "available": True,
        "answer": result["answer"],
        "sources": result["sources"],
        "passages": result["passages"],
        "used_llm": result["used_llm"],
        "notice": result["notice"],
    }
