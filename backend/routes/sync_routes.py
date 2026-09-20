import json
from typing import List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db
from models import User, StudySet, Folder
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

    return {
        "success": True,
        "sets_count": len(payload.sets),
        "folders_count": len(payload.folders),
    }
