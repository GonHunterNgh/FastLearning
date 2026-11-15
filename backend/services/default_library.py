import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import update

from models import DeletedFolder, DeletedSet, ExtensionImport, Folder, StudySet, User

DEFAULT_SETS = json.loads((Path(__file__).resolve().parents[2] / 'shared/default-study-sets.json').read_text())
DEMO_IDS = {item['id'] for item in DEFAULT_SETS}


def lock_library_user(db, user_id):
    # Serialize read/modify/write on SQLite too, where SELECT FOR UPDATE is ignored.
    if db.bind.dialect.name == 'sqlite':
        db.execute(update(User).where(User.id == user_id).values(token_version=User.token_version))
    else:
        db.query(User).filter(User.id == user_id).with_for_update().one()


def read_list(value):
    try:
        parsed = json.loads(value or '[]')
    except (ValueError, TypeError):
        raise HTTPException(409, 'Dữ liệu bộ từ không hợp lệ. Chưa có thay đổi nào được lưu.')
    if not isinstance(parsed, list):
        raise HTTPException(409, 'Dữ liệu bộ từ không hợp lệ. Chưa có thay đổi nào được lưu.')
    return parsed


def ensure_default_library(db, user):
    deleted = {s.set_id for s in db.query(DeletedSet).filter_by(user_id=user.id)}
    existing = {s.id for s in db.query(StudySet).filter_by(user_id=user.id)}
    added = []
    for item in DEFAULT_SETS:
        if item['id'] not in deleted and item['id'] not in existing:
            added.append(item['id'])
            db.add(StudySet(id=item['id'], user_id=user.id, title=item['title'],
                            description=item.get('description', ''),
                            cards=json.dumps(item['cards'], ensure_ascii=False), is_shared=False))
    available = [s['id'] for s in DEFAULT_SETS if s['id'] not in deleted]
    if available and not db.query(DeletedFolder).filter_by(user_id=user.id, folder_id='folder-demo').first():
        folder = db.get(Folder, ('folder-demo', user.id))
        if folder is None:
            db.add(Folder(id='folder-demo', user_id=user.id, name='Thư mục Mẫu',
                          color='#c0392b', set_ids=json.dumps(available)))
        else:
            ids = [sid for sid in read_list(folder.set_ids) if sid not in deleted]
            folder.set_ids = json.dumps(list(dict.fromkeys([*ids, *added])))
    db.flush()


def _target_id(db, user_id, kind):
    model, tombstone, field = (StudySet, DeletedSet, 'set_id') if kind == 'set' else (Folder, DeletedFolder, 'folder_id')
    deleted = {getattr(row, field) for row in db.query(tombstone).filter_by(user_id=user_id)}
    index = 0
    while True:
        candidate = f'{kind}-extension-import' + (f'-{index}' if index else '')
        if candidate not in deleted:
            return candidate, db.get(model, (candidate, user_id))
        index += 1


def default_import_target(db, user_id, create=False):
    set_id, study_set = _target_id(db, user_id, 'set')
    folder_id, folder = _target_id(db, user_id, 'folder')
    if create:
        if study_set is None:
            study_set = StudySet(id=set_id, user_id=user_id, title='import',
                                 description='Từ vựng lưu từ extension QuizFast', cards='[]', is_shared=False)
            db.add(study_set)
        if folder is None:
            folder = Folder(id=folder_id, user_id=user_id, name='import từ extension', color='#c0392b', set_ids='[]')
            db.add(folder)
        ids = read_list(folder.set_ids)
        if set_id not in ids:
            folder.set_ids = json.dumps([*ids, set_id])
        db.flush()
    return study_set, folder


def import_stats(db, user_id, now=None):
    now = now or datetime.now(timezone.utc)
    local = now.astimezone(timezone(timedelta(hours=7)))
    start = local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    end = start + timedelta(days=1)
    imports = db.query(ExtensionImport).filter_by(user_id=user_id).all()
    live_ids = set()
    # New imports record their target set, so normal stats only inspect sets
    # touched by the extension. Legacy rows without set_id still require a
    # one-time full scan to preserve their retained count accurately.
    imported_set_ids = {row.set_id for row in imports if row.set_id}
    set_query = db.query(StudySet).filter(StudySet.user_id == user_id)
    if not imports:
        set_query = set_query.filter(False)
    elif imported_set_ids and not any(row.set_id is None for row in imports):
        set_query = set_query.filter(StudySet.id.in_(imported_set_ids))
    for study_set in set_query:
        for card in read_list(study_set.cards):
            if isinstance(card, dict) and card.get('id') is not None:
                live_ids.add(str(card['id']))
    def in_today(row):
        stamp = row.created_at
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return start <= stamp < end
    return {'todayAdded': sum(in_today(row) for row in imports),
            'retained': sum(str(row.card_id) in live_ids for row in imports),
            'date': local.date().isoformat(), 'timezone': 'Asia/Ho_Chi_Minh'}
