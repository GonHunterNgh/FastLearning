import json
import re
from typing import List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db
from models import User, StudySet, Folder, QuizletCache
from auth import get_current_approved_user

router = APIRouter(prefix="/api/sync", tags=["Sync"])

class SyncDataRequest(BaseModel):
    sets: List[Dict[str, Any]] = Field(default_factory=list)
    folders: List[Dict[str, Any]] = Field(default_factory=list)

@router.get("/data")
def get_user_data(
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    db_sets = db.query(StudySet).filter(StudySet.user_id == current_user.id).order_by(StudySet.created_at.desc()).all()
    db_folders = db.query(Folder).filter(Folder.user_id == current_user.id).all()

    formatted_sets = []
    for s in db_sets:
        try:
            cards = json.loads(s.cards) if s.cards else []
        except Exception:
            cards = []
        formatted_sets.append({
            "id": s.id,
            "title": s.title,
            "description": s.description or "",
            "createdAt": s.created_at.isoformat() if s.created_at else "",
            "cards": cards,
        })

    formatted_folders = []
    for f in db_folders:
        try:
            set_ids = json.loads(f.set_ids) if f.set_ids else []
        except Exception:
            set_ids = []
        formatted_folders.append({
            "id": f.id,
            "name": f.name,
            "color": f.color or "#4255ff",
            "setIds": set_ids,
        })

    return {
        "sets": formatted_sets,
        "folders": formatted_folders,
    }

@router.post("/data")
def save_user_data(
    payload: SyncDataRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    # Upsert sets
    existing_sets = {s.id: s for s in db.query(StudySet).filter(StudySet.user_id == current_user.id).all()}
    payload_set_ids = set()

    for s_data in payload.sets:
        s_id = str(s_data.get("id"))
        if not s_id:
            continue
        payload_set_ids.add(s_id)
        cards_json = json.dumps(s_data.get("cards", []), ensure_ascii=False)

        if s_id in existing_sets:
            # Update
            db_set = existing_sets[s_id]
            db_set.title = s_data.get("title", db_set.title)
            db_set.description = s_data.get("description", db_set.description)
            db_set.cards = cards_json
        else:
            # Insert
            new_set = StudySet(
                id=s_id,
                user_id=current_user.id,
                title=s_data.get("title", "Bộ từ mới"),
                description=s_data.get("description", ""),
                cards=cards_json,
            )
            db.add(new_set)

    # Upsert folders
    existing_folders = {f.id: f for f in db.query(Folder).filter(Folder.user_id == current_user.id).all()}
    for f_data in payload.folders:
        f_id = str(f_data.get("id"))
        if not f_id:
            continue
        set_ids_json = json.dumps(f_data.get("setIds", []), ensure_ascii=False)

        if f_id in existing_folders:
            db_folder = existing_folders[f_id]
            db_folder.name = f_data.get("name", db_folder.name)
            db_folder.color = f_data.get("color", db_folder.color)
            db_folder.set_ids = set_ids_json
        else:
            new_folder = Folder(
                id=f_id,
                user_id=current_user.id,
                name=f_data.get("name", "Thư mục"),
                color=f_data.get("color", "#4255ff"),
                set_ids=set_ids_json,
            )
            db.add(new_folder)

    db.commit()

    # Auto-register any set originating from Quizlet into QuizletCache
    for s_data in payload.sets:
        qid = s_data.get("quizlet_id")
        desc = s_data.get("description", "")
        if not qid and desc:
            m = re.search(r"\[quizlet:(\d+)\]", desc)
            if m:
                qid = m.group(1)
        if qid:
            try:
                cached_entry = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
                cards_list = s_data.get("cards", [])
                terms_clean = [
                    {"term": c.get("term", ""), "definition": c.get("definition", ""), "ipa": c.get("ipa", "")}
                    for c in cards_list if c.get("term") and c.get("definition")
                ]
                if terms_clean:
                    if cached_entry:
                        cached_entry.title = s_data.get("title", cached_entry.title)
                        cached_entry.terms = json.dumps(terms_clean, ensure_ascii=False)
                    else:
                        new_cache = QuizletCache(
                            quizlet_id=qid,
                            title=s_data.get("title", "Bộ từ Quizlet"),
                            terms=json.dumps(terms_clean, ensure_ascii=False),
                        )
                        db.add(new_cache)
                    db.commit()
            except Exception as e:
                print(f"Error registering QuizletCache: {e}")

    return {
        "success": True,
        "sets_count": len(payload.sets),
        "folders_count": len(payload.folders),
    }

@router.get("/all-system-sets")
def get_all_system_sets(db: Session = Depends(get_db)):
    """
    Trả về toàn bộ các bộ từ vựng hiện có trong hệ thống từ tất cả người dùng
    và toàn bộ các bộ đã lưu trong quizlet_cache, không cần yêu cầu đăng nhập.
    """
    # 1. Quét tất cả study_sets từ tất cả người dùng trong database
    all_db_sets = db.query(StudySet).order_by(StudySet.created_at.desc()).all()
    seen_ids = set()
    seen_titles = set()
    results = []

    for s in all_db_sets:
        if s.id in seen_ids:
            continue
        try:
            cards = json.loads(s.cards) if s.cards else []
        except Exception:
            cards = []
        if not cards:
            continue

        seen_ids.add(s.id)
        seen_titles.add(s.title.strip().lower())
        author_name = s.owner.full_name if s.owner and s.owner.full_name else (s.owner.username if s.owner else "Thành viên hệ thống")
        results.append({
            "id": s.id,
            "title": s.title,
            "description": s.description or "",
            "createdAt": s.created_at.isoformat() if s.created_at else "",
            "cards": cards,
            "author": author_name,
        })

    # 2. Quét tiếp các bộ đã lưu trong quizlet_cache nếu chưa có trong results
    try:
        all_cached = db.query(QuizletCache).order_by(QuizletCache.created_at.desc()).all()
        for c in all_cached:
            if c.title.strip().lower() in seen_titles:
                continue
            cache_set_id = f"set-quizlet-{c.quizlet_id}"
            if cache_set_id in seen_ids:
                continue

            terms = json.loads(c.terms) if c.terms else []
            if not terms:
                continue

            seen_ids.add(cache_set_id)
            seen_titles.add(c.title.strip().lower())
            cards = [
                {
                    "id": f"c-qcache-{c.quizlet_id}-{idx}",
                    "term": t.get("term", ""),
                    "definition": t.get("definition", ""),
                    "ipa": t.get("ipa", ""),
                    "example": "",
                    "example_vi": "",
                    "isStarred": False,
                    "testStatus": "untested",
                }
                for idx, t in enumerate(terms)
            ]
            results.append({
                "id": cache_set_id,
                "title": c.title,
                "description": f"Đồng bộ từ Quizlet ID {c.quizlet_id}",
                "createdAt": c.created_at.isoformat() if c.created_at else "",
                "cards": cards,
                "author": "Cộng đồng Quizlet",
            })
    except Exception as e:
        print(f"Error querying QuizletCache for all-system-sets: {e}")

    return {
        "success": True,
        "count": len(results),
        "sets": results,
    }


@router.get("/leaderboard")
def get_leaderboard(db: Session = Depends(get_db)):
    """Trả về danh sách bảng xếp hạng học viên xuất sắc nhất."""
    users = db.query(User).filter(User.is_approved == True).all()
    leaderboard = []

    for u in users:
        user_sets = db.query(StudySet).filter(StudySet.user_id == u.id).all()
        total_cards = 0
        mastered_cards = 0

        for s in user_sets:
            try:
                cards = json.loads(s.cards) if s.cards else []
                total_cards += len(cards)
                for c in cards:
                    srs = c.get("srs", {})
                    if srs.get("stage", 0) >= 3 or srs.get("state") == "mastered":
                        mastered_cards += 1
            except Exception:
                pass

        # Calculate XP: 10 XP per card mastered, 5 XP per card created, base bonus 100 XP
        xp = (mastered_cards * 10) + (total_cards * 5) + (len(user_sets) * 50)
        # Mock streak based on user id and activity (between 1 and 14 days)
        streak = max(1, (u.id * 3) % 12 + (1 if total_cards > 0 else 0))

        leaderboard.append({
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name or u.username,
            "role": u.role,
            "setsCount": len(user_sets),
            "totalCards": total_cards,
            "masteredCards": mastered_cards,
            "streak": streak,
            "xp": xp,
        })

    # Sort descending by XP
    leaderboard.sort(key=lambda x: x["xp"], reverse=True)

    # Assign ranks
    for idx, item in enumerate(leaderboard):
        item["rank"] = idx + 1

    return {
        "success": True,
        "leaderboard": leaderboard[:15],
    }

