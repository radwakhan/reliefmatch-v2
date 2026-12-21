"""RAG Disaster Knowledge Assistant endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.real_ops.auth import require_roles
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
async def ask_knowledge(payload: KnowledgeAskRequest):
    return ask_knowledge_assistant(payload.question, top_k=payload.top_k)
