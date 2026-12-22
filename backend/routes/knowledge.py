"""RAG Disaster Knowledge Assistant endpoints."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Request

from backend.real_ops.auth import require_roles
from backend.real_ops.rate_limit import api_rate_limiter, get_client_ip
from backend.schemas import KnowledgeAskRequest
from backend.services.intelligence_service import (
    ask_knowledge_assistant,
    get_knowledge_status,
)

router = APIRouter(
    prefix="/api/knowledge",
    tags=["knowledge"],
    dependencies=[Depends(require_roles("operator"))],
)


@router.get("/status")
async def knowledge_status():
    return get_knowledge_status()


@router.post("/ask")
async def ask_knowledge(payload: KnowledgeAskRequest, request: Request):
    api_rate_limiter.check(f"rag_ask:{get_client_ip(request)}", limit=20, window_seconds=60)
    return await asyncio.to_thread(ask_knowledge_assistant, payload.question, top_k=payload.top_k)
