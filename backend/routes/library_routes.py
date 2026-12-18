"""Built-in Vocabulary Library & Cross-Set Lemma SRS API Routes."""

import hashlib
import json
import re
import threading
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Literal

import config
from auth import get_admin_user, get_current_approved_user, get_optional_user
from database import get_db
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from middleware.rate_limiter import rate_limit
from models import (
    Folder,
    LibraryProgressOp,
    LibraryRevertOp,
    LibrarySet,
    LibrarySetItem,
    StudySet,
    User,
    UserActivityLog,
    UserLemmaProgress,
    UserLemmaStar,
    UserLibraryEnrollment,
    WordBankLemma,
    utcnow,
)
from pydantic import BaseModel, Field, StrictInt, field_validator
from routes.dictionary_routes import invalidate_suggest_cache
from services.default_library import lock_library_user
from services.ipu_srs import (
    MAX_LAPSE_COUNT,
    add_days,
    calculate_next_review_ipu,
    to_camel_srs,
    vn_today_str,
)
from services.library_taxonomy import (
    ATTRIBUTION_SOURCES,
    ESSENTIAL_1000_TOPICS,
    IELTS_TOPICS,
    SHARE_ALIKE_NOTICE,
    TOEIC_UNITS,
    TRACK_META,
)
from services.sync_revision import etag_matches
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/library", tags=["Library"])

GUEST_PREVIEW_LIMIT = 5
MAX_PROGRESS_BATCH = 100
OFFLINE_OP_MAX_AGE_DAYS = 7
OP_LEDGER_TTL_DAYS = 30
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _require_library_enabled() -> None:
    if not getattr(config, "LIBRARY_ENABLED", True):
        raise HTTPException(status_code=503, detail="Thư viện từ vựng hiện đang tạm tắt.")


def _parse_json_list(raw: str | None) -> list[Any]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _parse_json_dict(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def _hydrate_card(
    lemma: WordBankLemma,
    *,
    progress_row: UserLemmaProgress | None,
    is_starred: bool,
    today_str: str,
    include_srs: bool = True,
) -> dict[str, Any]:
    term = f"{lemma.word} ({lemma.pos})" if lemma.pos else lemma.word
    card: dict[str, Any] = {
        "id": f"lib:{lemma.lemma_id}",
        "lemmaId": lemma.lemma_id,
        "word": lemma.word,
        "pos": lemma.pos,
        "term": term,
        "ipa": lemma.ipa or lemma.ipa_us or "",
        "ipaUs": lemma.ipa_us or "",
        "cefr": lemma.cefr or "",
        "definition": lemma.meaning_vi or lemma.meaning_en or "",
        "shortMeaningVi": getattr(lemma, "short_meaning_vi", None) or "",
        "meaningVi": lemma.meaning_vi or "",
        "meaningEn": lemma.meaning_en or "",
        "example": lemma.example_en or "",
        "example_vi": lemma.example_vi or "",
        "collocations": _parse_json_list(lemma.collocations),
        "confusables": _parse_json_list(getattr(lemma, "confusables", "[]")),
        "wordFamily": _parse_json_list(lemma.word_family),
        "topicTags": _parse_json_list(lemma.topic_tags),
        "listTags": _parse_json_list(lemma.list_tags),
        "contentVersion": int(lemma.content_version or 1),
        "isLibraryCard": True,
        "originSetId": "__library__",
        "isStarred": bool(is_starred) if include_srs else False,
    }
    if include_srs:
        card["srs"] = to_camel_srs(progress_row, fallback_today=today_str)
    return card


def _compute_user_set_stats(
    db: Session,
    user_id: int,
    set_ids: list[str],
    today_str: str,
) -> dict[str, dict[str, int]]:
    if not set_ids:
        return {}
    rows = (
        db.query(
            LibrarySetItem.set_id,
            UserLemmaProgress.stage,
            UserLemmaProgress.state,
            UserLemmaProgress.due_date,
            UserLemmaProgress.last_reviewed_date,
        )
        .join(
            UserLemmaProgress,
            (UserLemmaProgress.lemma_id == LibrarySetItem.lemma_id)
            & (UserLemmaProgress.user_id == user_id),
        )
        .filter(LibrarySetItem.set_id.in_(set_ids))
        .all()
    )
    stats: dict[str, dict[str, int]] = {}
    for set_id, stage, state, due_date, last_reviewed in rows:
        entry = stats.setdefault(set_id, {"learnedCount": 0, "masteredCount": 0, "reviewDueCount": 0})
        st_num = int(stage or 0)
        if st_num > 0:
            entry["learnedCount"] += 1
        if (st_num > 0 or last_reviewed) and due_date and str(due_date)[:10] <= today_str:
            entry["reviewDueCount"] += 1
        if st_num >= 5 or state == "mastered":
            entry["masteredCount"] += 1
    return stats


_MANIFEST_CATALOG_LOCK = threading.Lock()
_MANIFEST_CATALOG_CACHE: dict[str, Any] = {"signature": None, "data": None}


def invalidate_manifest_cache() -> None:
    """Clear cached static library catalog & essentialTopics."""
    with _MANIFEST_CATALOG_LOCK:
        _MANIFEST_CATALOG_CACHE["signature"] = None
        _MANIFEST_CATALOG_CACHE["data"] = None


def _dt_sig(val: Any) -> str | None:
    if val is None:
        return None
    return val.isoformat() if hasattr(val, "isoformat") else str(val)


def _get_static_manifest_catalog(db: Session) -> dict[str, Any]:
    """Cache static published sets, track counts, total published lemmas & essentialTopics in RAM
    keyed by DB URL + DB-backed catalog revision + max(updated_at) / counts so edits/seeds refresh immediately."""
    from tools.vocab_pipeline.seed_library import get_library_catalog_revision

    bind_url = str(getattr(getattr(db, "bind", None), "url", ""))
    catalog_rev = get_library_catalog_revision(db)
    set_sig_row = (
        db.query(func.max(LibrarySet.updated_at), func.count(LibrarySet.id), func.sum(LibrarySet.version))
        .filter(LibrarySet.is_published == True)
        .first()
    )
    lemma_sig_row = (
        db.query(func.max(WordBankLemma.updated_at), func.count(WordBankLemma.lemma_id))
        .filter(WordBankLemma.status == "published")
        .first()
    )
    signature = (
        bind_url,
        catalog_rev,
        _dt_sig(set_sig_row[0]) if set_sig_row else None,
        int(set_sig_row[1] or 0) if set_sig_row else 0,
        int(set_sig_row[2] or 0) if set_sig_row else 0,
        _dt_sig(lemma_sig_row[0]) if lemma_sig_row else None,
        int(lemma_sig_row[1] or 0) if lemma_sig_row else 0,
    )

    with _MANIFEST_CATALOG_LOCK:
        if _MANIFEST_CATALOG_CACHE["signature"] == signature and _MANIFEST_CATALOG_CACHE["data"] is not None:
            return _MANIFEST_CATALOG_CACHE["data"]

    published_sets = (
        db.query(LibrarySet)
        .filter(LibrarySet.is_published == True)
        .order_by(LibrarySet.track.asc(), LibrarySet.order_index.asc(), LibrarySet.id.asc())
        .all()
    )
    track_counts: dict[str, int] = defaultdict(int)
    base_sets: list[dict[str, Any]] = []
    essential_set_ids: list[str] = []
    for s in published_sets:
        track_counts[s.track] += 1
        if s.track == "essential_1000":
            essential_set_ids.append(s.id)
        base_sets.append(
            {
                "id": s.id,
                "slug": s.slug,
                "title": s.title,
                "description": s.description or "",
                "track": s.track,
                "unitGroup": s.unit_group or "",
                "topicTag": s.topic_tag or "",
                "lessonNo": s.lesson_no,
                "cefrBand": s.cefr_band or "",
                "lemmaCount": int(s.lemma_count or 0),
                "orderIndex": int(s.order_index or 0),
                "version": int(s.version or 1),
            }
        )

    tracks_out = [
        {**t, "setCount": track_counts.get(t["id"], 0)}
        for t in TRACK_META
    ]

    total_published_lemmas = int(lemma_sig_row[1] or 0) if lemma_sig_row else 0

    topic_counts: dict[str, int] = defaultdict(int)
    if essential_set_ids:
        ess_lemma_ids = [
            r[0]
            for r in db.query(LibrarySetItem.lemma_id)
            .filter(LibrarySetItem.set_id.in_(essential_set_ids))
            .distinct()
            .all()
        ]
        if ess_lemma_ids:
            for (raw_tags,) in (
                db.query(WordBankLemma.topic_tags)
                .filter(WordBankLemma.lemma_id.in_(ess_lemma_ids), WordBankLemma.status == "published")
                .all()
            ):
                for tag in _parse_json_list(raw_tags):
                    topic_counts[tag] += 1
    essential_topics_out = [
        {**t, "lemmaCount": topic_counts.get(t["id"], 0)}
        for t in ESSENTIAL_1000_TOPICS
    ]

    catalog = {
        "base_sets": base_sets,
        "all_set_ids": [s["id"] for s in base_sets],
        "tracks": tracks_out,
        "total_published_lemmas": total_published_lemmas,
        "essential_topics": essential_topics_out,
    }
    with _MANIFEST_CATALOG_LOCK:
        _MANIFEST_CATALOG_CACHE["signature"] = signature
        _MANIFEST_CATALOG_CACHE["data"] = catalog
    return catalog


@router.get("/manifest")
def get_library_manifest(
    request: Request,
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    today_str = vn_today_str()
    catalog = _get_static_manifest_catalog(db)

    enrolled_map: dict[str, UserLibraryEnrollment] = {}
    stats_by_set: dict[str, dict[str, int]] = {}
    starred_lemma_ids: list[str] = []
    user_summary = {"totalLearnedLemmas": 0, "totalMasteredLemmas": 0}

    if current_user is not None:
        enrollments = (
            db.query(UserLibraryEnrollment)
            .filter(UserLibraryEnrollment.user_id == current_user.id)
            .order_by(UserLibraryEnrollment.last_studied_at.desc(), UserLibraryEnrollment.set_id.asc())
            .all()
        )
        enrolled_map = {e.set_id: e for e in enrollments}
        starred_lemma_ids = sorted(
            r[0]
            for r in db.query(UserLemmaStar.lemma_id)
            .filter(UserLemmaStar.user_id == current_user.id)
            .all()
        )
        stats_by_set = _compute_user_set_stats(db, current_user.id, catalog["all_set_ids"], today_str)
        user_summary["totalLearnedLemmas"] = (
            db.query(func.count(UserLemmaProgress.lemma_id))
            .filter(UserLemmaProgress.user_id == current_user.id, UserLemmaProgress.stage > 0)
            .scalar()
            or 0
        )
        user_summary["totalMasteredLemmas"] = (
            db.query(func.count(UserLemmaProgress.lemma_id))
            .filter(UserLemmaProgress.user_id == current_user.id, UserLemmaProgress.stage >= 5)
            .scalar()
            or 0
        )

    serialized_sets = []
    for base in catalog["base_sets"]:
        sid = base["id"]
        enr = enrolled_map.get(sid)
        st = stats_by_set.get(sid, {"learnedCount": 0, "masteredCount": 0, "reviewDueCount": 0})
        serialized_sets.append(
            {
                **base,
                "isEnrolled": enr is not None,
                "folderId": enr.folder_id if enr else None,
                "lastPosition": int(enr.last_position or 0) if enr else 0,
                "enrolledAt": enr.enrolled_at.isoformat() if enr and enr.enrolled_at else None,
                "lastStudiedAt": enr.last_studied_at.isoformat() if enr and enr.last_studied_at else None,
                "learnedCount": st["learnedCount"],
                "masteredCount": st["masteredCount"],
                "reviewDueCount": st["reviewDueCount"],
            }
        )

    payload = {
        "enabled": True,
        "authenticated": current_user is not None,
        "guestPreviewLimit": GUEST_PREVIEW_LIMIT,
        "totalPublishedSets": len(serialized_sets),
        "totalPublishedLemmas": catalog["total_published_lemmas"],
        "tracks": catalog["tracks"],
        "essentialTopics": catalog["essential_topics"],
        "ieltsTopics": IELTS_TOPICS,
        "toeicUnits": TOEIC_UNITS,
        "sets": serialized_sets,
        "enrolledSetIds": [e.set_id for e in enrolled_map.values()],
        "starredLemmaIds": starred_lemma_ids,
        "userSummary": user_summary,
    }

    body = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    etag = f'"{hashlib.sha256(body).hexdigest()}"'
    cache_control = "private, no-cache" if current_user is not None else "public, max-age=300"
    headers = {"ETag": etag, "Cache-Control": cache_control}
    if etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type="application/json", headers=headers)


@router.get("/sets/{set_id}")
def get_library_set_detail(
    set_id: str,
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    lib_set = (
        db.query(LibrarySet)
        .filter(LibrarySet.id == set_id, LibrarySet.is_published == True)
        .first()
    )
    if not lib_set:
        raise HTTPException(status_code=404, detail="Không tìm thấy bộ từ trong thư viện.")

    rows = (
        db.query(LibrarySetItem.position, WordBankLemma)
        .join(WordBankLemma, WordBankLemma.lemma_id == LibrarySetItem.lemma_id)
        .filter(LibrarySetItem.set_id == set_id, WordBankLemma.status == "published")
        .order_by(LibrarySetItem.position.asc())
        .all()
    )

    total_cards = len(rows)
    is_guest = current_user is None
    selected_rows = rows[:GUEST_PREVIEW_LIMIT] if is_guest else rows
    today_str = vn_today_str()

    progress_by_lemma: dict[str, UserLemmaProgress] = {}
    starred_ids: set[str] = set()
    enrollment: UserLibraryEnrollment | None = None

    if not is_guest:
        lemma_ids = [lemma.lemma_id for _, lemma in selected_rows]
        if lemma_ids:
            for row in (
                db.query(UserLemmaProgress)
                .filter(
                    UserLemmaProgress.user_id == current_user.id,
                    UserLemmaProgress.lemma_id.in_(lemma_ids),
                )
                .all()
            ):
                progress_by_lemma[row.lemma_id] = row
            starred_ids = {
                r[0]
                for r in db.query(UserLemmaStar.lemma_id)
                .filter(
                    UserLemmaStar.user_id == current_user.id,
                    UserLemmaStar.lemma_id.in_(lemma_ids),
                )
                .all()
            }
        enrollment = db.get(UserLibraryEnrollment, (current_user.id, set_id))

    cards = [
        _hydrate_card(
            lemma,
            progress_row=progress_by_lemma.get(lemma.lemma_id),
            is_starred=lemma.lemma_id in starred_ids,
            today_str=today_str,
            include_srs=not is_guest,
        )
        for _, lemma in selected_rows
    ]

    return {
        "id": lib_set.id,
        "slug": lib_set.slug,
        "title": lib_set.title,
        "description": lib_set.description or "",
        "track": lib_set.track,
        "unitGroup": lib_set.unit_group or "",
        "topicTag": lib_set.topic_tag or "",
        "lessonNo": lib_set.lesson_no,
        "cefrBand": lib_set.cefr_band or "",
        "version": int(lib_set.version or 1),
        "isLibrarySet": True,
        "isPreview": is_guest,
        "totalCards": total_cards,
        "isEnrolled": enrollment is not None,
        "lastPosition": int(enrollment.last_position or 0) if enrollment else 0,
        "cards": cards,
    }


@router.get("/topic-view")
@rate_limit(max_requests=30, window_seconds=60, endpoint_name="library_topic_view", bypass_authenticated=True)
def get_essential_topic_view(
    request: Request,
    track: str = Query("essential_1000"),
    topic: str = Query(..., min_length=1, max_length=80),
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Dynamic topic view over lemmas in a track (e.g. 16 topics inside 1000 Essential)."""
    _require_library_enabled()
    today_str = vn_today_str()
    is_guest = current_user is None

    set_ids = [
        r[0]
        for r in db.query(LibrarySet.id)
        .filter(LibrarySet.track == track, LibrarySet.is_published == True)
        .all()
    ]
    if not set_ids:
        return {"track": track, "topic": topic, "isPreview": is_guest, "totalCards": 0, "cards": []}

    lemma_ids_in_track = [
        r[0]
        for r in db.query(LibrarySetItem.lemma_id)
        .filter(LibrarySetItem.set_id.in_(set_ids))
        .distinct()
        .all()
    ]
    if not lemma_ids_in_track:
        return {"track": track, "topic": topic, "isPreview": is_guest, "totalCards": 0, "cards": []}

    lemmas = (
        db.query(WordBankLemma)
        .filter(
            WordBankLemma.lemma_id.in_(lemma_ids_in_track),
            WordBankLemma.status == "published",
        )
        .order_by(WordBankLemma.frequency_rank.asc().nullslast(), WordBankLemma.word.asc())
        .all()
    )
    matched = [lm for lm in lemmas if topic in _parse_json_list(lm.topic_tags)]
    total_cards = len(matched)
    selected = matched[:GUEST_PREVIEW_LIMIT] if is_guest else matched

    progress_by_lemma: dict[str, UserLemmaProgress] = {}
    starred_ids: set[str] = set()
    if not is_guest and selected:
        sel_ids = [lm.lemma_id for lm in selected]
        for row in (
            db.query(UserLemmaProgress)
            .filter(UserLemmaProgress.user_id == current_user.id, UserLemmaProgress.lemma_id.in_(sel_ids))
            .all()
        ):
            progress_by_lemma[row.lemma_id] = row
        starred_ids = {
            r[0]
            for r in db.query(UserLemmaStar.lemma_id)
            .filter(UserLemmaStar.user_id == current_user.id, UserLemmaStar.lemma_id.in_(sel_ids))
            .all()
        }

    topic_meta = next((t for t in ESSENTIAL_1000_TOPICS if t["id"] == topic), None)
    if topic_meta is None:
        ielts_meta = next((t for t in IELTS_TOPICS if t["id"] == topic), None)
        topic_label = f"{ielts_meta['vi']} ({ielts_meta['en']})" if ielts_meta else topic
    else:
        topic_label = topic_meta["label"]
    track_meta = next((t for t in TRACK_META if t["id"] == track), None)
    track_label = track_meta["shortTitle"] if track_meta else track

    return {
        "id": f"lib-topic-{track}-{topic}",
        "title": f"{track_label} · Chủ đề: {topic_label}",
        "description": f"Tổng hợp các từ thuộc chủ đề {topic_label} trong lộ trình {track_label}.",
        "track": track,
        "topic": topic,
        "isLibrarySet": True,
        "isTopicView": True,
        "isPreview": is_guest,
        "totalCards": total_cards,
        "cards": [
            _hydrate_card(
                lm,
                progress_row=progress_by_lemma.get(lm.lemma_id),
                is_starred=lm.lemma_id in starred_ids,
                today_str=today_str,
                include_srs=not is_guest,
            )
            for lm in selected
        ],
    }


def _escape_like(val: str) -> str:
    return val.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/search")
@rate_limit(max_requests=45, window_seconds=60, endpoint_name="library_search", bypass_authenticated=True)
def search_library(
    request: Request,
    q: str = Query("", max_length=100),
    track: str | None = Query(None, max_length=40),
    topic: str | None = Query(None, max_length=80),
    limit: int = Query(40, ge=1, le=100),
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    query_str = q.strip()
    sets_q = db.query(LibrarySet).filter(LibrarySet.is_published == True)
    if track:
        sets_q = sets_q.filter(LibrarySet.track == track)
    if topic:
        sets_q = sets_q.filter(LibrarySet.topic_tag == topic)
    if query_str:
        like_pat = f"%{_escape_like(query_str)}%"
        sets_q = sets_q.filter(
            or_(
                LibrarySet.title.ilike(like_pat, escape="\\"),
                LibrarySet.description.ilike(like_pat, escape="\\"),
                LibrarySet.unit_group.ilike(like_pat, escape="\\"),
            )
        )
    matched_sets = (
        sets_q.order_by(LibrarySet.track.asc(), LibrarySet.order_index.asc()).limit(limit).all()
    )

    matched_lemmas = []
    if query_str:
        like_pat = f"%{_escape_like(query_str)}%"
        lemmas_q = (
            db.query(WordBankLemma)
            .filter(
                WordBankLemma.status == "published",
                or_(
                    WordBankLemma.word.ilike(like_pat, escape="\\"),
                    WordBankLemma.short_meaning_vi.ilike(like_pat, escape="\\"),
                    WordBankLemma.meaning_vi.ilike(like_pat, escape="\\"),
                ),
            )
        )
        if track or topic:
            containing_set_q = (
                db.query(LibrarySetItem.lemma_id)
                .join(LibrarySet, LibrarySet.id == LibrarySetItem.set_id)
                .filter(
                    LibrarySetItem.lemma_id == WordBankLemma.lemma_id,
                    LibrarySet.is_published == True,
                )
            )
            if track:
                containing_set_q = containing_set_q.filter(LibrarySet.track == track)
            if topic:
                containing_set_q = containing_set_q.filter(LibrarySet.topic_tag == topic)
            lemmas_q = lemmas_q.filter(containing_set_q.exists())
        lemmas = (
            lemmas_q.order_by(WordBankLemma.frequency_rank.asc().nullslast(), WordBankLemma.word.asc())
            .limit(min(limit, 20))
            .all()
        )
        lemma_ids = [lm.lemma_id for lm in lemmas]
        sets_by_lemma: dict[str, list[dict[str, Any]]] = defaultdict(list)
        if lemma_ids:
            link_q = (
                db.query(LibrarySetItem.lemma_id, LibrarySet)
                .join(LibrarySet, LibrarySet.id == LibrarySetItem.set_id)
                .filter(
                    LibrarySetItem.lemma_id.in_(lemma_ids),
                    LibrarySet.is_published == True,
                )
            )
            if track:
                link_q = link_q.filter(LibrarySet.track == track)
            if topic:
                link_q = link_q.filter(LibrarySet.topic_tag == topic)
            for lid, lib_s in link_q.order_by(LibrarySet.order_index.asc(), LibrarySet.id.asc()).all():
                bucket = sets_by_lemma[lid]
                if len(bucket) < 4 and all(item["id"] != lib_s.id for item in bucket):
                    bucket.append(
                        {
                            "id": lib_s.id,
                            "slug": lib_s.slug,
                            "title": lib_s.title,
                            "track": lib_s.track,
                            "version": int(lib_s.version or 1),
                        }
                    )
        matched_lemmas = [
            {
                "lemmaId": lm.lemma_id,
                "word": lm.word,
                "pos": lm.pos,
                "ipa": lm.ipa or lm.ipa_us or "",
                "shortMeaningVi": getattr(lm, "short_meaning_vi", None) or "",
                "meaningVi": getattr(lm, "short_meaning_vi", None) or lm.meaning_vi,
                "cefr": lm.cefr or "",
                "sets": sets_by_lemma.get(lm.lemma_id, []),
            }
            for lm in lemmas
            if not (track or topic) or sets_by_lemma.get(lm.lemma_id)
        ]

    return {
        "query": query_str,
        "sets": [
            {
                "id": s.id,
                "slug": s.slug,
                "title": s.title,
                "track": s.track,
                "topicTag": s.topic_tag or "",
                "unitGroup": s.unit_group or "",
                "lessonNo": s.lesson_no,
                "lemmaCount": int(s.lemma_count or 0),
            }
            for s in matched_sets
        ],
        "lemmas": matched_lemmas,
    }


class EnrollUpdateRequest(BaseModel):
    folder_id: str | None = None
    last_position: int | None = Field(default=None, ge=0)


@router.post("/enroll/{set_id}")
def enroll_library_set(
    set_id: str,
    payload: EnrollUpdateRequest | None = None,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    lib_set = (
        db.query(LibrarySet)
        .filter(LibrarySet.id == set_id, LibrarySet.is_published == True)
        .first()
    )
    if not lib_set:
        raise HTTPException(status_code=404, detail="Không tìm thấy bộ từ trong thư viện.")

    folder_provided = payload is not None and "folder_id" in payload.model_fields_set
    norm_folder_id = (
        (payload.folder_id.strip() or None)
        if folder_provided and isinstance(payload.folder_id, str)
        else None
    )
    if folder_provided and norm_folder_id is not None:
        owned_folder = (
            db.query(Folder.id)
            .filter(Folder.id == norm_folder_id, Folder.user_id == current_user.id)
            .first()
        )
        if owned_folder is None:
            raise HTTPException(status_code=400, detail="Thư mục không hợp lệ hoặc không thuộc tài khoản của bạn.")

    max_pos = max(0, int(lib_set.lemma_count or 1) - 1)
    clamped_pos = (
        min(payload.last_position, max_pos)
        if (payload and payload.last_position is not None)
        else None
    )

    now = utcnow()
    enrollment = db.get(UserLibraryEnrollment, (current_user.id, set_id))
    if enrollment is None:
        new_enr = UserLibraryEnrollment(
            user_id=current_user.id,
            set_id=set_id,
            folder_id=norm_folder_id if folder_provided else None,
            last_position=clamped_pos if clamped_pos is not None else 0,
            enrolled_at=now,
            last_studied_at=now,
        )
        try:
            with db.begin_nested():
                db.add(new_enr)
                db.flush()
            enrollment = new_enr
        except IntegrityError:
            enrollment = db.get(UserLibraryEnrollment, (current_user.id, set_id))
            if enrollment is None:
                raise HTTPException(status_code=409, detail="Không thể lưu ghi danh bộ từ, vui lòng thử lại.")
            enrollment.last_studied_at = now
            if folder_provided:
                enrollment.folder_id = norm_folder_id
            if clamped_pos is not None:
                enrollment.last_position = clamped_pos
    else:
        enrollment.last_studied_at = now
        if payload:
            if folder_provided:
                enrollment.folder_id = norm_folder_id
            if clamped_pos is not None:
                enrollment.last_position = clamped_pos
    db.commit()
    return {
        "ok": True,
        "setId": set_id,
        "isEnrolled": True,
        "folderId": enrollment.folder_id,
        "lastPosition": int(enrollment.last_position or 0),
    }


@router.delete("/enroll/{set_id}")
def unenroll_library_set(
    set_id: str,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    enrollment = db.get(UserLibraryEnrollment, (current_user.id, set_id))
    if enrollment is not None:
        db.delete(enrollment)
        db.commit()
    return {"ok": True, "setId": set_id, "isEnrolled": False}


class LemmaProgressOpIn(BaseModel):
    client_op_id: str = Field(..., min_length=1, max_length=64)
    lemma_id: str = Field(..., min_length=1, max_length=120)
    is_known: bool
    client_studied_date: str = Field(..., min_length=10, max_length=10)


class LemmaProgressDeltaRequest(BaseModel):
    ops: list[LemmaProgressOpIn] = Field(default_factory=list)
    set_id: str | None = None
    last_position: int | None = Field(default=None, ge=0)
    set_positions: dict[str, int | None] | None = None


@router.post("/progress/delta")
def sync_lemma_progress_delta(
    payload: LemmaProgressDeltaRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    if len(payload.ops) > MAX_PROGRESS_BATCH:
        raise HTTPException(status_code=400, detail=f"Tối đa {MAX_PROGRESS_BATCH} thao tác mỗi lượt đồng bộ.")

    lock_library_user(db, current_user.id)
    now = utcnow()
    vn_today = vn_today_str(now)
    min_allowed_date = add_days(vn_today, -OFFLINE_OP_MAX_AGE_DAYS)
    cutoff_dt = now - timedelta(days=OP_LEDGER_TTL_DAYS)

    # Prune old ledger ops (> 30 days) for this user
    db.query(LibraryProgressOp).filter(
        LibraryProgressOp.user_id == current_user.id,
        LibraryProgressOp.created_at < cutoff_dt,
    ).delete(synchronize_session=False)

    op_ids = [op.client_op_id for op in payload.ops]
    existing_op_ids = set()
    if op_ids:
        existing_op_ids = {
            r[0]
            for r in db.query(LibraryProgressOp.client_op_id)
            .filter(
                LibraryProgressOp.user_id == current_user.id,
                LibraryProgressOp.client_op_id.in_(op_ids),
            )
            .all()
        }

    acked_op_ids: list[str] = []
    dropped_stale_op_ids: list[str] = []
    seen_in_batch: set[str] = set()
    pending_ops = []

    for idx, op in enumerate(payload.ops):
        if op.client_op_id in seen_in_batch or op.client_op_id in existing_op_ids:
            acked_op_ids.append(op.client_op_id)
            continue
        seen_in_batch.add(op.client_op_id)

        if not _DATE_RE.match(op.client_studied_date):
            dropped_stale_op_ids.append(op.client_op_id)
            acked_op_ids.append(op.client_op_id)
            continue

        if op.client_studied_date < min_allowed_date:
            # Drop stale offline op (> 7 days old) and ack so client removes it from IndexedDB queue
            dropped_stale_op_ids.append(op.client_op_id)
            acked_op_ids.append(op.client_op_id)
            continue

        effective_date = min(op.client_studied_date, vn_today)
        pending_ops.append((effective_date, idx, op.client_op_id, op))

    # Deterministic replay order: (effective_date ASC, batch_index ASC, client_op_id ASC)
    pending_ops.sort(key=lambda item: (item[0], item[1], item[2]))

    target_lemma_ids = sorted({item[3].lemma_id for item in pending_ops})
    valid_lemmas = set()
    if target_lemma_ids:
        valid_lemmas = {
            r[0]
            for r in db.query(WordBankLemma.lemma_id)
            .filter(WordBankLemma.lemma_id.in_(target_lemma_ids))
            .all()
        }

    progress_rows: dict[str, UserLemmaProgress] = {}
    if valid_lemmas:
        for row in (
            db.query(UserLemmaProgress)
            .filter(
                UserLemmaProgress.user_id == current_user.id,
                UserLemmaProgress.lemma_id.in_(valid_lemmas),
            )
            .all()
        ):
            progress_rows[row.lemma_id] = row

    updated_progress: dict[str, dict[str, Any]] = {}
    activity_deltas_by_date: dict[str, list[int]] = {}  # date -> [reviews, correct, incorrect]
    for effective_date, _, client_op_id, op in pending_ops:
        if op.lemma_id not in valid_lemmas:
            dropped_stale_op_ids.append(client_op_id)
            acked_op_ids.append(client_op_id)
            continue

        # Reserve client_op_id first inside a savepoint so concurrent duplicate ops never 500 the batch
        try:
            with db.begin_nested():
                db.add(
                    LibraryProgressOp(
                        user_id=current_user.id,
                        client_op_id=client_op_id,
                        lemma_id=op.lemma_id,
                        studied_date=effective_date,
                        is_known=op.is_known,
                        created_at=now,
                    )
                )
                db.flush()
        except IntegrityError:
            acked_op_ids.append(client_op_id)
            continue

        row = progress_rows.get(op.lemma_id)
        current_srs = to_camel_srs(row, fallback_today=effective_date) if row is not None else None
        next_srs = calculate_next_review_ipu(current_srs, op.is_known, effective_date)

        if row is None:
            new_row = UserLemmaProgress(
                user_id=current_user.id,
                lemma_id=op.lemma_id,
                stage=next_srs["stage"],
                state=next_srs["state"],
                due_date=next_srs["dueDate"],
                first_studied_date=next_srs.get("firstStudiedDate") or effective_date,
                last_advanced_date=next_srs.get("lastAdvancedDate"),
                last_reviewed_date=next_srs.get("lastReviewedDate") or effective_date,
                lapse_count=int(next_srs.get("lapseCount", 0) or 0),
                updated_at=now,
            )
            try:
                with db.begin_nested():
                    db.add(new_row)
                    db.flush()
                row = new_row
            except IntegrityError:
                row = db.get(UserLemmaProgress, (current_user.id, op.lemma_id))
                if row is None:
                    raise
                recomputed = calculate_next_review_ipu(
                    to_camel_srs(row, fallback_today=effective_date), op.is_known, effective_date
                )
                row.stage = recomputed["stage"]
                row.state = recomputed["state"]
                row.due_date = recomputed["dueDate"]
                if not row.first_studied_date:
                    row.first_studied_date = recomputed.get("firstStudiedDate") or effective_date
                row.last_advanced_date = recomputed.get("lastAdvancedDate")
                prev_rev = row.last_reviewed_date or ""
                new_rev = recomputed.get("lastReviewedDate") or effective_date
                row.last_reviewed_date = max(prev_rev, new_rev)
                row.lapse_count = int(recomputed.get("lapseCount", 0) or 0)
                row.updated_at = now
            progress_rows[op.lemma_id] = row
        else:
            row.stage = next_srs["stage"]
            row.state = next_srs["state"]
            row.due_date = next_srs["dueDate"]
            if not row.first_studied_date:
                row.first_studied_date = next_srs.get("firstStudiedDate") or effective_date
            row.last_advanced_date = next_srs.get("lastAdvancedDate")
            prev_rev = row.last_reviewed_date or ""
            new_rev = next_srs.get("lastReviewedDate") or effective_date
            row.last_reviewed_date = max(prev_rev, new_rev)
            row.lapse_count = int(next_srs.get("lapseCount", 0) or 0)
            row.updated_at = now

        acked_op_ids.append(client_op_id)
        updated_progress[op.lemma_id] = to_camel_srs(row, fallback_today=vn_today)
        day_bucket = activity_deltas_by_date.setdefault(effective_date, [0, 0, 0])
        day_bucket[0] += 1
        if op.is_known:
            day_bucket[1] += 1
        else:
            day_bucket[2] += 1

    # Persist daily library review counts into UserActivityLog inside the same locked transaction
    # so overview heatmaps & streaks preserve historical study dates even after repeated lemma reviews.
    for act_date, (rev_delta, corr_delta, inc_delta) in activity_deltas_by_date.items():
        act_row = (
            db.query(UserActivityLog)
            .filter(
                UserActivityLog.user_id == current_user.id,
                UserActivityLog.activity_date == act_date,
            )
            .first()
        )
        if act_row is None:
            new_act = UserActivityLog(
                user_id=current_user.id,
                activity_date=act_date,
                cards_studied=rev_delta,
                reviews_count=rev_delta,
                correct_count=corr_delta,
                incorrect_count=inc_delta,
            )
            try:
                with db.begin_nested():
                    db.add(new_act)
                    db.flush()
            except IntegrityError:
                act_row = (
                    db.query(UserActivityLog)
                    .filter(
                        UserActivityLog.user_id == current_user.id,
                        UserActivityLog.activity_date == act_date,
                    )
                    .first()
                )
                if act_row is not None:
                    act_row.cards_studied = int(act_row.cards_studied or 0) + rev_delta
                    act_row.reviews_count = int(act_row.reviews_count or 0) + rev_delta
                    act_row.correct_count = int(act_row.correct_count or 0) + corr_delta
                    act_row.incorrect_count = int(act_row.incorrect_count or 0) + inc_delta
        else:
            act_row.cards_studied = int(act_row.cards_studied or 0) + rev_delta
            act_row.reviews_count = int(act_row.reviews_count or 0) + rev_delta
            act_row.correct_count = int(act_row.correct_count or 0) + corr_delta
            act_row.incorrect_count = int(act_row.incorrect_count or 0) + inc_delta

    positions_to_update: dict[str, int | None] = {}
    if payload.set_positions:
        for sid, pos_val in payload.set_positions.items():
            if sid:
                positions_to_update[str(sid)] = (
                    max(0, int(pos_val))
                    if isinstance(pos_val, int) and not isinstance(pos_val, bool)
                    else None
                )
    if payload.set_id:
        if payload.last_position is not None:
            positions_to_update[payload.set_id] = payload.last_position
        elif payload.set_id not in positions_to_update:
            positions_to_update[payload.set_id] = None

    for sid, pos_val in positions_to_update.items():
        enr = db.get(UserLibraryEnrollment, (current_user.id, sid))
        if enr is not None:
            enr.last_studied_at = now
            if pos_val is not None:
                lib_s = db.get(LibrarySet, sid)
                max_p = max(0, int(lib_s.lemma_count or 1) - 1) if lib_s else pos_val
                enr.last_position = min(pos_val, max_p)

    db.commit()
    return {
        "ok": True,
        "vnToday": vn_today,
        "ackedOpIds": acked_op_ids,
        "droppedStaleOpIds": dropped_stale_op_ids,
        "progress": updated_progress,
    }


class StarToggleRequest(BaseModel):
    starred: bool


class PreviousSrsPayload(BaseModel):
    stage: StrictInt = Field(default=0, ge=0, le=6)
    state: Literal["new", "learning", "mastered"] | None = None
    dueDate: str | None = None
    firstStudiedDate: str | None = None
    lastAdvancedDate: str | None = None
    lastReviewedDate: str | None = None
    lapseCount: StrictInt | None = Field(default=None, ge=0, le=MAX_LAPSE_COUNT)

    @field_validator("dueDate", "firstStudiedDate", "lastAdvancedDate", "lastReviewedDate")
    @classmethod
    def validate_srs_dates(cls, value):
        if value is None or value == "":
            return None
        if not isinstance(value, str) or not _DATE_RE.match(value):
            raise ValueError("Date must use YYYY-MM-DD format")
        try:
            datetime.strptime(value, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError("Date must be a valid calendar date") from exc
        return value


class RevertLemmaProgressRequest(BaseModel):
    previous_srs: PreviousSrsPayload | None = None
    client_op_id: str | None = Field(default=None, min_length=1, max_length=64)
    reverted_op_id: str | None = Field(default=None, min_length=1, max_length=64)


def _current_revert_srs(db: Session, current_user: User, lemma_id: str, now: datetime):
    row = db.get(UserLemmaProgress, (current_user.id, lemma_id))
    return to_camel_srs(row, fallback_today=vn_today_str(now)) if row else None


@router.put("/progress/{lemma_id}")
def revert_lemma_progress(
    lemma_id: str,
    payload: RevertLemmaProgressRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Revert a single lemma's SRS state when the learner clicks Undo in a study session."""
    _require_library_enabled()
    lemma = db.get(WordBankLemma, lemma_id)
    if lemma is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy từ trong word bank.")

    lock_library_user(db, current_user.id)
    now = utcnow()
    cutoff_dt = now - timedelta(days=OP_LEDGER_TTL_DAYS)
    db.query(LibraryRevertOp).filter(
        LibraryRevertOp.user_id == current_user.id,
        LibraryRevertOp.created_at < cutoff_dt,
    ).delete(synchronize_session=False)
    if payload.client_op_id:
        try:
            with db.begin_nested():
                db.add(LibraryRevertOp(
                    user_id=current_user.id,
                    client_op_id=payload.client_op_id,
                    lemma_id=lemma_id,
                    created_at=now,
                ))
                db.flush()
        except IntegrityError:
            db.commit()
            return {
                "ok": True,
                "lemmaId": lemma_id,
                "srs": _current_revert_srs(db, current_user, lemma_id, now),
                "deduped": True,
            }

    existing = db.get(UserLemmaProgress, (current_user.id, lemma_id))
    prev = payload.previous_srs.model_dump(by_alias=True) if payload.previous_srs is not None else None
    is_reset_to_new = (
        prev is None
        or (prev.get("stage", 0) <= 0 and not prev.get("lastReviewedDate") and not prev.get("firstStudiedDate"))
    )
    if is_reset_to_new:
        if existing is not None:
            db.delete(existing)
        db.commit()
        return {"ok": True, "lemmaId": lemma_id, "srs": None}

    stage = prev["stage"]
    state = prev.get("state") or ("mastered" if stage >= 5 else ("learning" if stage > 0 else "new"))
    due_date = prev.get("dueDate") or vn_today_str(now)
    first_studied = prev.get("firstStudiedDate")
    last_advanced = prev.get("lastAdvancedDate")
    last_reviewed = prev.get("lastReviewedDate")
    prev_lapse = prev.get("lapseCount")
    # Only reverse lapse_count when undo explicitly references an applied unknown LibraryProgressOp;
    # never overwrite existing lapse_count from a potentially stale device snapshot.
    should_decrement_lapse = False
    if payload.reverted_op_id:
        orig_op = db.get(LibraryProgressOp, (current_user.id, payload.reverted_op_id))
        if orig_op is not None and orig_op.lemma_id == lemma_id and orig_op.is_known is False:
            should_decrement_lapse = True

    if existing is None:
        new_prog = UserLemmaProgress(
            user_id=current_user.id,
            lemma_id=lemma_id,
            stage=stage,
            state=state,
            due_date=due_date,
            first_studied_date=first_studied,
            last_advanced_date=last_advanced,
            last_reviewed_date=last_reviewed,
            lapse_count=min(MAX_LAPSE_COUNT, int(prev_lapse)) if prev_lapse is not None else 0,
            updated_at=now,
        )
        try:
            with db.begin_nested():
                db.add(new_prog)
                db.flush()
            existing = new_prog
        except IntegrityError:
            existing = db.get(UserLemmaProgress, (current_user.id, lemma_id))
            if existing is None:
                raise
            existing.stage = stage
            existing.state = state
            existing.due_date = due_date
            existing.first_studied_date = first_studied
            existing.last_advanced_date = last_advanced
            existing.last_reviewed_date = last_reviewed
            if should_decrement_lapse:
                existing.lapse_count = max(0, int(existing.lapse_count or 0) - 1)
            existing.updated_at = now
    else:
        existing.stage = stage
        existing.state = state
        existing.due_date = due_date
        existing.first_studied_date = first_studied
        existing.last_advanced_date = last_advanced
        existing.last_reviewed_date = last_reviewed
        if should_decrement_lapse:
            existing.lapse_count = max(0, int(existing.lapse_count or 0) - 1)
        existing.updated_at = now
    db.commit()
    return {"ok": True, "lemmaId": lemma_id, "srs": to_camel_srs(existing, fallback_today=vn_today_str(now))}


@router.put("/stars/{lemma_id}")
def toggle_lemma_star(
    lemma_id: str,
    payload: StarToggleRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    lemma = db.get(WordBankLemma, lemma_id)
    if lemma is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy từ trong word bank.")

    lock_library_user(db, current_user.id)
    existing = db.get(UserLemmaStar, (current_user.id, lemma_id))
    if payload.starred:
        if existing is None:
            try:
                with db.begin_nested():
                    db.add(UserLemmaStar(user_id=current_user.id, lemma_id=lemma_id, starred_at=utcnow()))
                    db.flush()
            except IntegrityError:
                pass
    else:
        if existing is not None:
            db.delete(existing)
    db.commit()
    return {"ok": True, "lemmaId": lemma_id, "isStarred": payload.starred}


@router.post("/sets/{set_id}/fork")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="library_fork", bypass_authenticated=False, key_by_user=True)
def fork_library_set_to_personal(
    set_id: str,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Explicit opt-in fork: creates a detached personal StudySet copy so the user can freely edit cards."""
    _require_library_enabled()
    lib_set = (
        db.query(LibrarySet)
        .filter(LibrarySet.id == set_id, LibrarySet.is_published == True)
        .first()
    )
    if not lib_set:
        raise HTTPException(status_code=404, detail="Không tìm thấy bộ từ trong thư viện.")

    idem_clean = None
    if idempotency_key is not None:
        idem_clean = idempotency_key.strip()
        if len(idem_clean) > 128:
            raise HTTPException(status_code=400, detail="Idempotency-Key quá dài (tối đa 128 ký tự).")

    if idem_clean:
        fork_digest = hashlib.sha256(
            f"{current_user.id}:{set_id}:{idem_clean}".encode()
        ).hexdigest()[:16]
        new_set_id = f"set-fork-{fork_digest}"
    else:
        new_set_id = f"set-fork-{uuid.uuid4().hex[:12]}"
    if idem_clean:
        existing = db.get(StudySet, (new_set_id, current_user.id))
        if existing is not None:
            cards = json.loads(existing.cards or "[]")
            return {
                "ok": True,
                "set": {
                    "id": existing.id,
                    "title": existing.title,
                    "description": existing.description,
                    "createdAt": existing.created_at.isoformat() if existing.created_at else "",
                    "cards": cards,
                    "isShared": False,
                },
            }

    rows = (
        db.query(LibrarySetItem.position, WordBankLemma)
        .join(WordBankLemma, WordBankLemma.lemma_id == LibrarySetItem.lemma_id)
        .filter(LibrarySetItem.set_id == set_id, WordBankLemma.status == "published")
        .order_by(LibrarySetItem.position.asc())
        .all()
    )

    cards = []
    for idx, (_, lemma) in enumerate(rows):
        cards.append(
            {
                "id": f"c-fork-{idx}-{lemma.lemma_id}",
                "lemmaId": lemma.lemma_id,
                "term": f"{lemma.word} ({lemma.pos})" if lemma.pos else lemma.word,
                "ipa": lemma.ipa or lemma.ipa_us or "",
                "definition": lemma.meaning_vi or lemma.meaning_en or "",
                "shortMeaningVi": getattr(lemma, "short_meaning_vi", None) or "",
                "meaningVi": lemma.meaning_vi or "",
                "meaningEn": lemma.meaning_en or "",
                "example": lemma.example_en or "",
                "example_vi": lemma.example_vi or "",
                "isStarred": False,
            }
        )

    personal_set = StudySet(
        id=new_set_id,
        user_id=current_user.id,
        title=f"{lib_set.title} (Bản sao)",
        description=lib_set.description or f"Bản sao cá nhân từ bộ thư viện {lib_set.title}",
        cards=json.dumps(cards, ensure_ascii=False),
        is_shared=False,
    )
    try:
        with db.begin_nested():
            db.add(personal_set)
            db.flush()
    except IntegrityError:
        existing = db.get(StudySet, (new_set_id, current_user.id))
        if existing is None:
            raise
        cards = json.loads(existing.cards or "[]")
        return {
            "ok": True,
            "set": {
                "id": existing.id,
                "title": existing.title,
                "description": existing.description,
                "createdAt": existing.created_at.isoformat() if existing.created_at else "",
                "cards": cards,
                "isShared": False,
            },
        }
    db.commit()
    return {
        "ok": True,
        "set": {
            "id": personal_set.id,
            "title": personal_set.title,
            "description": personal_set.description,
            "createdAt": personal_set.created_at.isoformat() if personal_set.created_at else "",
            "cards": cards,
            "isShared": False,
        },
    }


@router.get("/attribution")
def get_library_attribution():
    return {
        "sources": ATTRIBUTION_SOURCES,
        "shareAlikeNotice": SHARE_ALIKE_NOTICE,
    }


@router.get("/admin/review-queue")
def admin_list_review_queue(
    status: str = Query("needs_review"),
    q: str = Query("", max_length=100),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    _admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    query = db.query(WordBankLemma)
    if status and status != "all":
        query = query.filter(WordBankLemma.status == status)
    if q.strip():
        like_pat = f"%{_escape_like(q.strip())}%"
        query = query.filter(
            or_(
                WordBankLemma.word.ilike(like_pat, escape="\\"),
                WordBankLemma.meaning_vi.ilike(like_pat, escape="\\"),
            )
        )
    total = query.count()
    items = (
        query.order_by(WordBankLemma.frequency_rank.asc().nullslast(), WordBankLemma.word.asc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return {
        "total": total,
        "items": [
            {
                "lemmaId": lm.lemma_id,
                "word": lm.word,
                "pos": lm.pos,
                "ipa": lm.ipa,
                "ipaUs": lm.ipa_us,
                "cefr": lm.cefr,
                "meaningEn": lm.meaning_en,
                "meaningVi": lm.meaning_vi,
                "exampleEn": lm.example_en,
                "exampleVi": lm.example_vi,
                "status": lm.status,
                "contentVersion": int(lm.content_version or 1),
                "sourceAttribution": _parse_json_dict(lm.source_attribution),
            }
            for lm in items
        ],
    }


class AdminLemmaPatchRequest(BaseModel):
    ipa: str | None = Field(default=None, max_length=120)
    meaning_en: str | None = Field(default=None, max_length=2000)
    meaning_vi: str | None = Field(default=None, max_length=2000)
    short_meaning_vi: str | None = Field(default=None, max_length=80)
    example_en: str | None = Field(default=None, max_length=2000)
    example_vi: str | None = Field(default=None, max_length=2000)
    cefr: str | None = Field(default=None, max_length=10)
    status: str | None = Field(default=None, pattern="^(draft|needs_review|published)$")


@router.patch("/admin/lemmas/{lemma_id}")
def admin_update_lemma(
    lemma_id: str,
    payload: AdminLemmaPatchRequest,
    _admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    _require_library_enabled()
    lemma = db.get(WordBankLemma, lemma_id)
    if lemma is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục từ.")

    status_changed = payload.status is not None and lemma.status != payload.status
    changed = False
    for field in ("ipa", "meaning_en", "meaning_vi", "short_meaning_vi", "example_en", "example_vi", "cefr", "status"):
        val = getattr(payload, field)
        if val is not None and getattr(lemma, field) != val:
            setattr(lemma, field, val)
            if field == "short_meaning_vi":
                lemma.short_meaning_status = "human_verified"
                lemma.short_meaning_version = int(getattr(lemma, "short_meaning_version", 1) or 1) + 1
            changed = True

    if changed:
        now = utcnow()
        lemma.content_version = int(lemma.content_version or 1) + 1
        lemma.updated_at = now
        db.flush()
        affected_set_ids = [
            r[0]
            for r in db.query(LibrarySetItem.set_id)
            .filter(LibrarySetItem.lemma_id == lemma.lemma_id)
            .distinct()
            .all()
        ]
        for sid in affected_set_ids:
            lib_set = db.get(LibrarySet, sid)
            if lib_set is None:
                continue
            lib_set.version = int(lib_set.version or 1) + 1
            lib_set.updated_at = now
            if status_changed:
                pub_count = (
                    db.query(func.count(LibrarySetItem.lemma_id))
                    .join(WordBankLemma, WordBankLemma.lemma_id == LibrarySetItem.lemma_id)
                    .filter(
                        LibrarySetItem.set_id == sid,
                        WordBankLemma.status == "published",
                    )
                    .scalar()
                    or 0
                )
                lib_set.lemma_count = int(pub_count)
        from tools.vocab_pipeline.seed_library import bump_library_catalog_revision
        bump_library_catalog_revision(db)
        db.commit()
        invalidate_suggest_cache()
        invalidate_manifest_cache()

    return {
        "ok": True,
        "lemmaId": lemma.lemma_id,
        "status": lemma.status,
        "contentVersion": int(lemma.content_version or 1),
    }
