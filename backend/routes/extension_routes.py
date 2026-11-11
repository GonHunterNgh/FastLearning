"""Extension routes: nhận thẻ từ vựng từ extension trình duyệt QuizFast.

POST /api/extension/cards — thêm 1 thẻ vào bộ của chính user đang đăng nhập
(bộ đích tìm theo tiêu đề, mặc định "Từ vựng từ web"; chưa có thì tạo mới).
Bắt buộc JWT của tài khoản đã được duyệt (get_current_approved_user).
Payload bị giới hạn kích thước bằng pydantic; user_id luôn lấy từ token,
không bao giờ nhận từ client. Thẻ ghi đúng format createEmptyCard của frontend.
"""
import json
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models import StudySet, User
from auth import get_current_approved_user
from routes.sync_routes import _enqueue_set_words

router = APIRouter(prefix="/api/extension", tags=["Extension"])

DEFAULT_SET_TITLE = "Từ vựng từ web"
MAX_CARDS_PER_SET = 5000
ALLOWED_POS = {"n", "v", "adj", "adv", "prep", "idiom", "phrase", "other"}


class ExtensionCardRequest(BaseModel):
    term: str = Field(..., min_length=1, max_length=200)
    pos: str = Field(default="other", max_length=20)
    ipa: str = Field(default="", max_length=200)
    definition: str = Field(..., min_length=1, max_length=1000)
    example: str = Field(default="", max_length=1000)
    example_vi: str = Field(default="", max_length=1000)
    set_title: Optional[str] = Field(default=None, max_length=255)


def build_card(payload: ExtensionCardRequest, ts_ms: int) -> Dict[str, Any]:
    """Dựng thẻ đúng format createEmptyCard của frontend (pos luôn là chuỗi tag)."""
    pos = payload.pos if payload.pos in ALLOWED_POS else "other"
    return {
        "id": f"card-{ts_ms}-0",
        "term": payload.term.strip(),
        "pos": pos,
        "ipa": payload.ipa.strip(),
        "definition": payload.definition.strip(),
        "example": payload.example.strip(),
        "example_vi": payload.example_vi.strip(),
        "isLoadingAi": False,
        "lastSuggestedTerm": "",
        "matchedExamples": [],
        "senses": [],
        "selectedSenseId": "",
        "aiOptions": {"definitions": [], "examples": []},
    }


def find_duplicate(cards: List[Any], term: str) -> bool:
    norm = term.strip().lower()
    if not norm:
        return False
    for c in cards:
        if isinstance(c, dict) and str(c.get("term", "")).strip().lower() == norm:
            return True
    return False


@router.post("/cards")
def add_extension_card(
    payload: ExtensionCardRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    title = (payload.set_title or "").strip() or DEFAULT_SET_TITLE
    study_set = (
        db.query(StudySet)
        .filter(StudySet.user_id == current_user.id, StudySet.title == title)
        .first()
    )
    if study_set is None:
        study_set = StudySet(
            id=f"set-ext-{int(time.time() * 1000)}",
            user_id=current_user.id,
            title=title,
            description="Từ vựng lưu từ extension QuizFast",
            cards="[]",
            is_shared=False,
        )
        db.add(study_set)
        db.flush()

    try:
        cards = json.loads(study_set.cards) if study_set.cards else []
    except Exception:
        cards = []
    if not isinstance(cards, list):
        cards = []

    if find_duplicate(cards, payload.term):
        return {"ok": True, "duplicate": True, "setId": study_set.id, "setTitle": title}

    if len(cards) >= MAX_CARDS_PER_SET:
        raise HTTPException(status_code=429, detail="Bộ từ đã đạt giới hạn 5000 thẻ.")

    card = build_card(payload, int(time.time() * 1000))
    cards.append(card)
    study_set.cards = json.dumps(cards, ensure_ascii=False)
    db.commit()

    _enqueue_set_words(
        db,
        [{"id": study_set.id, "title": title, "cards": cards}],
        is_admin=(getattr(current_user, "role", "") == "admin"),
    )
    return {
        "ok": True,
        "duplicate": False,
        "setId": study_set.id,
        "setTitle": title,
        "cardId": card["id"],
    }
