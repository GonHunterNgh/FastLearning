import hashlib
import json

from fastapi import HTTPException
from models import ExtensionImport, Folder, StudySet


def _revision_list(value):
    """Decode a list for sync metadata without turning a corrupt row into 409.

    A corrupt JSON value still gets a deterministic revision, so a client can
    observe and explicitly replace that row while unrelated library reads keep
    working. The strict ``read_list`` contract remains on write paths.
    """
    raw = value or '[]'
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        marker = hashlib.sha256(str(raw).encode('utf-8')).hexdigest()
        return {'__invalid_json__': marker}
    if not isinstance(parsed, list):
        marker = hashlib.sha256(json.dumps(parsed, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()
        return {'__invalid_list__': marker}
    return parsed


def revision(row, parsed_list=None):
    if isinstance(row, StudySet):
        items = parsed_list if parsed_list is not None else _revision_list(row.cards)
        value = [row.title, row.description or '', items, bool(row.is_shared)]
    else:
        items = parsed_list if parsed_list is not None else _revision_list(row.set_ids)
        value = [row.name, row.color or '', items]
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def library_revisions(
    db,
    user_id,
    preloaded_sets=None,
    preloaded_folders=None,
    parsed_cards=None,
    parsed_folder_set_ids=None,
):
    sets = preloaded_sets if preloaded_sets is not None else db.query(StudySet).filter_by(user_id=user_id)
    folders = preloaded_folders if preloaded_folders is not None else db.query(Folder).filter_by(user_id=user_id)
    return {
        'setRevisions': {
            s.id: revision(s, parsed_cards.get(s.id) if parsed_cards is not None else None)
            for s in sets
        },
        'folderRevisions': {
            f.id: revision(f, parsed_folder_set_ids.get(f.id) if parsed_folder_set_ids is not None else None)
            for f in folders
        },
    }


def _clean_sync_id(raw_id) -> str:
    if raw_id is None or isinstance(raw_id, bool) or not isinstance(raw_id, (str, int)):
        return ''
    s = str(raw_id).strip()
    return s if 0 < len(s) <= 100 else ''


def guard_revisions(db, user_id, payload):
    sets = {s.id: s for s in db.query(StudySet).filter_by(user_id=user_id)}
    folders = {f.id: f for f in db.query(Folder).filter_by(user_id=user_id)}
    imported = {str(r.card_id) for r in db.query(ExtensionImport).filter_by(user_id=user_id)}
    def safe_list(value):
        parsed = _revision_list(value)
        return parsed if isinstance(parsed, list) else []

    protected_sets = {s.id for s in sets.values() if any(
        isinstance(c, dict) and str(c.get('id')) in imported for c in safe_list(s.cards)
    )}
    protected_folders = {f.id for f in folders.values() if protected_sets.intersection(safe_list(f.set_ids))}
    conflicts = []
    for rows, changed, deleted, expected, protected in [
        (sets, payload.sets, payload.deleted_set_ids, payload.expectedSetRevisions, protected_sets),
        (folders, payload.folders, payload.deleted_folder_ids, payload.expectedFolderRevisions, protected_folders),
    ]:
        keys = {
            k for x in changed if isinstance(x, dict)
            for k in (_clean_sync_id(x.get('id')),) if k
        } | {k for d in deleted for k in (_clean_sync_id(d),) if k}
        for key in keys:
            row = rows.get(key)
            if key in expected:
                actual = revision(row) if row else None
                if expected[key] != actual:
                    conflicts.append(key)
            elif row and key in protected:
                conflicts.append(key)
    if conflicts:
        raise HTTPException(409, {'code': 'SYNC_CONFLICT', 'ids': conflicts,
                                  'message': 'Bộ từ đã thay đổi trên thiết bị khác. Tải dữ liệu mới trước khi đồng bộ.'})


def etag_matches(if_none_match: str | None, etag: str) -> bool:
    """RFC 7232 weak ETag comparison handling Nginx gzip W/"..." and comma-separated lists."""
    if not if_none_match:
        return False
    target = etag.strip()
    if target[:2].lower() == "w/":
        target = target[2:].strip()
    for token in if_none_match.split(","):
        cand = token.strip()
        if not cand:
            continue
        if cand == "*":
            return True
        if cand[:2].lower() == "w/":
            cand = cand[2:].strip()
        if cand == target:
            return True
    return False
