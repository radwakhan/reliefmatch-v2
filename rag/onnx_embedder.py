"""Lightweight ONNX Runtime embedder for sentence-transformers/all-MiniLM-L6-v2.

Replaces PyTorch + sentence-transformers + transformers at inference time while
producing 384-dimensional L2-normalized embeddings compatible with vector_index/.
"""

from __future__ import annotations

import os
import platform
import threading
from pathlib import Path
from typing import Iterable, List, Optional, Sequence

import numpy as np

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

DEFAULT_MODEL_REPO = "sentence-transformers/all-MiniLM-L6-v2"
DEFAULT_MAX_LENGTH = 256


def _default_onnx_candidates() -> List[str]:
    override = os.getenv("RELIEF_ONNX_MODEL_FILE", "").strip()
    candidates: List[str] = []
    if override:
        candidates.append(override)

    arch = platform.machine().lower()
    if arch in ("arm64", "aarch64"):
        candidates.append("onnx/model_qint8_arm64.onnx")
    else:
        candidates.append("onnx/model_quint8_avx2.onnx")

    # Universal FP32 ONNX fallback in case quantized operators are unsupported on host CPU
    if "onnx/model.onnx" not in candidates:
        candidates.append("onnx/model.onnx")
    return candidates


def _download_cached_first(repo_id: str, filename: str) -> Path:
    from huggingface_hub import hf_hub_download

    try:
        return Path(hf_hub_download(repo_id=repo_id, filename=filename, local_files_only=True))
    except Exception:
        return Path(hf_hub_download(repo_id=repo_id, filename=filename, local_files_only=False))


class OnnxMiniLMEmbedder:
    """Memory-tuned ONNX Runtime + tokenizers embedder matching SentenceTransformer.encode()."""

    def __init__(
        self,
        model_name: str = DEFAULT_MODEL_REPO,
        max_length: int = DEFAULT_MAX_LENGTH,
        onnx_candidates: Optional[Sequence[str]] = None,
    ) -> None:
        import onnxruntime as ort
        import tokenizers as tk_mod

        self.model_name = model_name
        self.max_length = max_length
        self._lock = threading.Lock()

        tok_path = _download_cached_first(model_name, "tokenizer.json")
        tok = tk_mod.Tokenizer.from_file(str(tok_path))
        if hasattr(tok, "enable_truncation"):
            # tokenizers 0.19.x - 0.23.x API
            tok.enable_truncation(max_length=self.max_length)
            tok.enable_padding(pad_id=0, pad_token="[PAD]")
            self._tokenizer = tok
        else:
            # tokenizers >= 1.0.0 reworked API (editable Tokenizer spec + compile())
            if hasattr(tk_mod, "set_max_threads"):
                tk_mod.set_max_threads(1)
            tok.truncation = tk_mod.Truncation(max_length=self.max_length)
            tok.padding = tk_mod.Padding(pad_id=0, pad_token="[PAD]")
            self._tokenizer = tok.compile()

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        opts.enable_mem_pattern = False
        opts.enable_cpu_mem_arena = False

        candidates = list(onnx_candidates) if onnx_candidates else _default_onnx_candidates()
        last_error: Optional[Exception] = None
        self._session = None
        self.active_onnx_file: Optional[str] = None

        for onnx_file in candidates:
            try:
                model_path = _download_cached_first(model_name, onnx_file)
                self._session = ort.InferenceSession(
                    str(model_path),
                    sess_options=opts,
                    providers=["CPUExecutionProvider"],
                )
                self.active_onnx_file = onnx_file
                break
            except Exception as exc:
                last_error = exc

        if self._session is None:
            raise RuntimeError(
                f"Could not initialize ONNX embedder for {model_name}: {last_error}"
            ) from last_error

        self._input_names = {inp.name for inp in self._session.get_inputs()}

    def encode(
        self,
        sentences: str | Iterable[str],
        batch_size: int = 32,
        normalize_embeddings: bool = True,
        show_progress_bar: bool = False,  # kept for SentenceTransformer API compatibility
        convert_to_numpy: bool = True,
    ) -> np.ndarray:
        del show_progress_bar, convert_to_numpy

        if isinstance(sentences, str):
            texts = [sentences]
        else:
            texts = [str(t) if t is not None else "" for t in sentences]

        if not texts:
            return np.zeros((0, 384), dtype="float32")

        step = max(1, int(batch_size))
        batches: List[np.ndarray] = []

        with self._lock:
            for start in range(0, len(texts), step):
                chunk = texts[start : start + step]
                encoded = self._tokenizer.encode_batch(chunk)
                input_ids = np.array([e.ids for e in encoded], dtype=np.int64)
                attention_mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)

                feeds = {
                    "input_ids": input_ids,
                    "attention_mask": attention_mask,
                }
                if "token_type_ids" in self._input_names:
                    feeds["token_type_ids"] = np.array([e.type_ids for e in encoded], dtype=np.int64)

                last_hidden = self._session.run(None, feeds)[0]
                mask = attention_mask[:, :, None].astype(np.float32)
                summed = (last_hidden * mask).sum(axis=1)
                counts = np.clip(mask.sum(axis=1), 1e-9, None)
                emb = summed / counts

                if normalize_embeddings:
                    norms = np.linalg.norm(emb, axis=1, keepdims=True)
                    emb = emb / np.clip(norms, 1e-12, None)

                batches.append(emb.astype("float32"))

        return batches[0] if len(batches) == 1 else np.vstack(batches)
