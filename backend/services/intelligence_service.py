"""Backend wrappers for priority_classifier, smart_priority, HumAID ML, and RAG."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Optional

import pandas as pd
from dotenv import load_dotenv

from smart_priority import assess_request, classify_batch, ml_status, pretty_category

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
ENV_PATH = PROJECT_ROOT / ".env"
SAMPLE_TWEETS_PATH = PROJECT_ROOT / "ml" / "data" / "humaid_sample.csv"
UIPATH_SAMPLE_PATH = PROJECT_ROOT / "uipath_incoming_emergencies.csv"

load_dotenv(ENV_PATH, override=True)

_rag_engine_instance = None
_rag_init_error: Optional[str] = None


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


def classify_messages_dataframe(df: pd.DataFrame, max_rows: int = 1000) -> dict[str, Any]:
    ready, reason = ml_status()
    if not ready:
        return {"available": False, "message": reason}
    if "tweet_text" not in df.columns:
        raise ValueError("CSV must contain a 'tweet_text' column.")

    clean = df.dropna(subset=["tweet_text"]).reset_index(drop=True)
    truncated = len(clean) > max_rows
    if truncated:
        clean = clean.head(max_rows)

    preds = classify_batch(clean["tweet_text"].astype(str).tolist())
    has_labels = "class_label" in clean.columns

    rows = []
    category_counts: dict[str, int] = {}
    confident_total = 0
    confident_correct = 0
    flagged_total = 0
    flagged_correct = 0
    total_correct = 0

    for idx, row in clean.iterrows():
        pred = preds[idx]
        ai_label = pred["label"]
        category_counts[ai_label] = category_counts.get(ai_label, 0) + 1
        human_label = (
            pretty_category(row["class_label"])
            if has_labels and pd.notna(row["class_label"])
            else None
        )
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

        rows.append(
            {
                "tweet": str(row["tweet_text"]),
                "event": str(row["event"]) if "event" in clean.columns and pd.notna(row["event"]) else "",
                "human_label": human_label,
                "ai_category": ai_label,
                "confidence": round(float(pred["confidence"]), 4),
                "requires_review": bool(pred["requires_review"]),
                "ml_priority": pred["ml_priority"],
                "correct": correct,
            }
        )

    confusion = []
    labels = []
    if has_labels:
        res_df = pd.DataFrame(rows)
        table = pd.crosstab(res_df["human_label"], res_df["ai_category"])
        labels = sorted(set(table.index) | set(table.columns))
        table = table.reindex(index=labels, columns=labels, fill_value=0)
        for h_lbl in labels:
            for a_lbl in labels:
                confusion.append(
                    {
                        "human_label": h_lbl,
                        "ai_category": a_lbl,
                        "count": int(table.loc[h_lbl, a_lbl]),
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


def classify_sample_dataset() -> dict[str, Any]:
    if not SAMPLE_TWEETS_PATH.exists():
        raise FileNotFoundError(f"Sample dataset not found at {SAMPLE_TWEETS_PATH}")
    df = pd.read_csv(SAMPLE_TWEETS_PATH)
    return classify_messages_dataframe(df)


def load_uipath_sample_rows() -> list[dict[str, Any]]:
    if not UIPATH_SAMPLE_PATH.exists():
        raise FileNotFoundError("uipath_incoming_emergencies.csv not found.")
    return pd.read_csv(UIPATH_SAMPLE_PATH).to_dict(orient="records")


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

    result = _rag_engine_instance.ask(question.strip(), top_k=top_k)
    return {
        "available": True,
        "answer": result["answer"],
        "sources": result["sources"],
        "passages": result["passages"],
        "used_llm": result["used_llm"],
        "notice": result["notice"],
    }
