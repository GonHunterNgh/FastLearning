import json
from datetime import UTC, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException
from models import DeletedFolder, DeletedSet, ExtensionImport, Folder, StudySet, User
from sqlalchemy import update

DEFAULT_SETS = json.loads((Path(__file__).resolve().parents[2] / 'shared/default-study-sets.json').read_text())
DEMO_IDS = {item['id'] for item in DEFAULT_SETS}
DEFAULT_EXT_FOLDER_NAME = 'Sổ tay Extension'
DEFAULT_EXT_SET_TITLE = 'Từ lưu nhanh'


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
            study_set = StudySet(id=set_id, user_id=user_id, title=DEFAULT_EXT_SET_TITLE,
                                 description='Từ vựng lưu từ extension QuizFast', cards='[]', is_shared=False)
            db.add(study_set)
        if folder is None:
            folder = Folder(id=folder_id, user_id=user_id, name=DEFAULT_EXT_FOLDER_NAME, color='#c0392b', set_ids='[]')
            db.add(folder)
        ids = read_list(folder.set_ids)
        if set_id not in ids:
            folder.set_ids = json.dumps([*ids, set_id])
        db.flush()
    return study_set, folder


def _extract_card_ids(cards) -> tuple[str, ...]:
    return tuple(
        str(card['id'])
        for card in cards
        if isinstance(card, dict) and card.get('id') is not None
    )


@lru_cache(maxsize=64)
def _card_ids_from_json(raw_cards: str) -> tuple[str, ...]:
    return _extract_card_ids(read_list(raw_cards))


def import_stats(
    db,
    user_id,
    now=None,
    preloaded_sets=None,
    preloaded_cards_by_set=None,
    commit_backfill=True,
):
    now = now or datetime.now(UTC)
    local = now.astimezone(timezone(timedelta(hours=7)))
    start = local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
    end = start + timedelta(days=1)
    imports = db.query(ExtensionImport).filter_by(user_id=user_id).all()
    if not imports:
        return {
            'todayAdded': 0,
            'retained': 0,
            'date': local.date().isoformat(),
            'timezone': 'Asia/Ho_Chi_Minh',
        }

    preloaded_cards = preloaded_cards_by_set or {}

    def iter_user_sets(target_ids=None):
        if preloaded_sets is not None:
            for study_set in preloaded_sets:
                if target_ids is None or study_set.id in target_ids:
                    yield study_set.id, study_set.cards
        else:
            query = db.query(StudySet.id, StudySet.cards).filter(StudySet.user_id == user_id)
            if target_ids is not None:
                query = query.filter(StudySet.id.in_(target_ids))
            yield from query

    live_ids = set()
    legacy_rows = [row for row in imports if row.set_id is None]
    if legacy_rows:
        # One-time backfill for legacy imports (set_id=None): scan sets once and
        # store resolved set_id (or "" for deleted/orphaned cards) so future
        # calls never fall back to a full library scan.
        card_to_set = {}
        for sid, raw_cards in iter_user_sets():
            ids = _extract_card_ids(preloaded_cards[sid]) if sid in preloaded_cards else _card_ids_from_json(raw_cards or '[]')
            live_ids.update(ids)
            for cid in ids:
                card_to_set.setdefault(cid, sid)
        for row in legacy_rows:
            row.set_id = card_to_set.get(str(row.card_id), '')
        if commit_backfill:
            db.commit()
        else:
            db.flush()
    else:
        imported_set_ids = {row.set_id for row in imports if row.set_id}
        for sid in imported_set_ids & preloaded_cards.keys():
            live_ids.update(_extract_card_ids(preloaded_cards[sid]))
        missing_set_ids = imported_set_ids - preloaded_cards.keys()
        if missing_set_ids:
            for _, raw_cards in iter_user_sets(missing_set_ids):
                live_ids.update(_card_ids_from_json(raw_cards or '[]'))

    def in_today(row):
        stamp = row.created_at
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=UTC)
        return start <= stamp < end

    return {
        'todayAdded': sum(in_today(row) for row in imports),
        'retained': sum(str(row.card_id) in live_ids for row in imports),
        'date': local.date().isoformat(),
        'timezone': 'Asia/Ho_Chi_Minh',
    }
