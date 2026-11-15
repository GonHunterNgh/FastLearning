import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from database import SessionLocal
from main import app
from models import DeletedFolder, DeletedSet, Folder, StudySet
from routes import extension_routes


@pytest.fixture
def library(auth_user, monkeypatch):
    monkeypatch.setattr(extension_routes, "_enqueue_set_words", lambda *a, **kw: None)
    from models import ExtensionImport
    with SessionLocal() as db:
        db.query(ExtensionImport).filter_by(user_id=auth_user['user_id']).delete()
        db.commit()
    return TestClient(app), {"Authorization": f"Bearer {auth_user['token']}"}, auth_user["user_id"]


def test_library_read_does_not_create_sets(library):
    client, headers, _ = library
    body = client.get('/api/extension/sets', headers=headers).json()
    assert body['sets'] == []
    assert body['defaultTarget']['setId'] is None


def test_bootstrap_samples_idempotent_and_preserves_edits(library):
    client, headers, uid = library
    first = client.post('/api/extension/bootstrap', headers=headers)
    assert first.status_code == 200
    expected = {'set-guest-trial', 'set-guest-fun-daily', 'set-kokoro-trial'}
    assert {s['id'] for s in first.json()['sets']} == expected
    assert sum(s['cards'] for s in first.json()['sets']) == 27
    with SessionLocal() as db:
        sample = db.get(StudySet, ('set-kokoro-trial', uid))
        sample.cards = json.dumps([{'id': 'edited', 'term': 'custom', 'definition': 'my edit'}])
        db.commit()
    second = client.post('/api/extension/bootstrap', headers=headers).json()
    assert len(second['sets']) == 3
    assert next(s for s in second['sets'] if s['id'] == 'set-kokoro-trial')['cards'] == 1
    assert set(second['folders'][0]['setIds']) == expected


def test_bootstrap_respects_deleted_samples_and_folder(library):
    client, headers, uid = library
    with SessionLocal() as db:
        db.add(DeletedSet(user_id=uid, set_id='set-guest-trial'))
        db.add(DeletedFolder(user_id=uid, folder_id='folder-demo', name='Thư mục Mẫu', set_ids='[]'))
        db.commit()
    result = client.post('/api/extension/bootstrap', headers=headers).json()
    assert 'sets' in result
    assert 'set-guest-trial' not in {s['id'] for s in result['sets']}
    assert result['folders'] == []


def test_default_import_links_folder_and_counts_only_new_cards(library):
    client, headers, uid = library
    payload = {'term': 'hello', 'definition': 'xin chào'}
    first = client.post('/api/extension/cards', headers=headers, json=payload).json()
    assert first['setTitle'] == 'import'
    assert first['setCardCount'] == 1
    assert first['stats']['todayAdded'] >= 1
    assert first['stats']['retained'] == 1
    duplicate = client.post('/api/extension/cards', headers=headers, json=payload).json()
    assert duplicate['duplicate'] is True
    assert duplicate['cardId'] == first['cardId']
    assert duplicate['stats'] == first['stats']
    with SessionLocal() as db:
        folder = db.get(Folder, (first['folderId'], uid))
        assert folder.name == 'import từ extension'
        assert first['setId'] in json.loads(folder.set_ids)
        study_set = db.get(StudySet, (first['setId'], uid))
        study_set.cards = '[]'
        db.commit()
    stats = client.get('/api/extension/sets', headers=headers).json()['stats']
    assert stats['todayAdded'] == first['stats']['todayAdded']
    assert stats['retained'] == 0


def test_deleted_import_target_is_recreated_only_on_save(library):
    client, headers, uid = library
    first = client.post('/api/extension/cards', headers=headers, json={'term': 'one', 'definition': 'một'}).json()
    assert 'folderId' in first
    with SessionLocal() as db:
        db.delete(db.get(StudySet, (first['setId'], uid)))
        db.delete(db.get(Folder, (first['folderId'], uid)))
        db.add(DeletedSet(user_id=uid, set_id=first['setId']))
        db.add(DeletedFolder(user_id=uid, folder_id=first['folderId'], name='import từ extension', set_ids='[]'))
        db.commit()
    assert client.get('/api/extension/sets', headers=headers).json()['sets'] == []
    second = client.post('/api/extension/cards', headers=headers, json={'term': 'two', 'definition': 'hai'}).json()
    assert second['setId'] != first['setId']
    assert second['folderId'] != first['folderId']


def test_stale_web_sync_cannot_erase_extension_card(library):
    client, headers, uid = library
    saved = client.post('/api/extension/cards', headers=headers, json={'term': 'hello', 'definition': 'chào'}).json()
    snapshot = client.get('/api/sync/data', headers=headers).json()
    before = next(s for s in snapshot['sets'] if s['id'] == saved['setId'])
    client.post('/api/extension/cards', headers=headers, json={'term': 'world', 'definition': 'thế giới'})
    before['title'] = 'Edited offline'
    res = client.post('/api/sync/delta', headers=headers, json={'sets': [before], 'expectedSetRevisions': snapshot.get('setRevisions', {})})
    assert res.status_code == 409
    with SessionLocal() as db:
        assert len(json.loads(db.get(StudySet, (saved['setId'], uid)).cards)) == 2
    latest = client.get('/api/sync/data', headers=headers).json()
    current = next(s for s in latest['sets'] if s['id'] == saved['setId'])
    current['cards'] = current['cards'][:1]
    res = client.post('/api/sync/delta', headers=headers, json={'sets': [current], 'expectedSetRevisions': latest['setRevisions']})
    assert res.status_code == 200
    assert client.get('/api/extension/sets', headers=headers).json()['stats']['retained'] == 1


def test_concurrent_extension_saves_do_not_drop_cards(library):
    from concurrent.futures import ThreadPoolExecutor
    client, headers, uid = library
    def save(word):
        return client.post('/api/extension/cards', headers=headers, json={'term': word, 'definition': word}).json()
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(save, ['alpha', 'beta', 'gamma', 'alpha']))
    assert all(r.get('ok') for r in results)
    assert len({r['setId'] for r in results}) == 1
    assert sum(r['duplicate'] for r in results) == 1
    body = client.get('/api/extension/sets', headers=headers).json()
    assert body['stats']['todayAdded'] == 3
    assert body['stats']['retained'] == 3
    assert len(body['folders']) == 1


def test_import_stats_use_vietnam_day_boundary(library):
    from models import ExtensionImport
    from services.default_library import import_stats
    _, _, uid = library
    with SessionLocal() as db:
        db.add_all([
            ExtensionImport(user_id=uid, card_id='before', set_id='missing', created_at=datetime(2026, 11, 14, 16, 59, tzinfo=timezone.utc)),
            ExtensionImport(user_id=uid, card_id='after', set_id='missing', created_at=datetime(2026, 11, 14, 17, 1, tzinfo=timezone.utc)),
        ])
        db.commit()
        result = import_stats(db, uid, datetime(2026, 11, 14, 18, tzinfo=timezone.utc))
        assert result['date'] == '2026-11-15'
        assert result['todayAdded'] == 1
        assert result['retained'] == 0


def test_import_stats_only_reads_sets_referenced_by_new_imports(library):
    from models import ExtensionImport
    from services import default_library

    _, _, uid = library
    with SessionLocal() as db:
        target = StudySet(id='import-target', user_id=uid, title='Target', cards=json.dumps([{'id': 'kept'}]))
        unrelated = StudySet(id='unrelated', user_id=uid, title='Unrelated', cards='not-json')
        db.add_all([target, unrelated, ExtensionImport(user_id=uid, card_id='kept', set_id=target.id)])
        db.commit()

        stats = default_library.import_stats(db, uid, datetime(2026, 11, 14, 18, tzinfo=timezone.utc))
        assert stats['retained'] == 1


def test_legacy_extension_import_table_gets_set_id_migration():
    from database import apply_schema_migrations

    legacy_engine = create_engine('sqlite:///:memory:')
    with legacy_engine.begin() as conn:
        conn.execute(text(
            'CREATE TABLE extension_imports ('
            'id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, '
            'card_id VARCHAR(100) NOT NULL, created_at DATETIME NOT NULL)'
        ))

    apply_schema_migrations(legacy_engine)
    columns = {column['name'] for column in inspect(legacy_engine).get_columns('extension_imports')}
    assert 'set_id' in columns
    indexes = {index['name'] for index in inspect(legacy_engine).get_indexes('extension_imports')}
    assert 'ix_extension_import_user_set' in indexes


def test_web_bootstrap_migrates_local_edits_after_extension_seed(library):
    client, headers, _ = library
    client.post('/api/extension/bootstrap', headers=headers)
    res = client.post('/api/sync/bootstrap', headers=headers, json={'sets': [{
        'id': 'set-guest-trial', 'title': 'My words', 'cards': [{'id': 'mine', 'term': 'custom', 'definition': 'edited'}]
    }]})
    assert res.status_code == 200
    synced = client.get('/api/sync/data', headers=headers).json()
    sample = next(s for s in synced['sets'] if s['id'] == 'set-guest-trial')
    assert sample['title'] == 'My words'
    assert sample['cards'][0]['definition'] == 'edited'
    client.post('/api/sync/bootstrap', headers=headers, json={'sets': [{
        'id': 'set-guest-trial', 'title': 'Other device', 'cards': []
    }]})
    synced = client.get('/api/sync/data', headers=headers).json()
    assert next(s for s in synced['sets'] if s['id'] == 'set-guest-trial')['title'] == 'My words'


def test_corrupt_target_is_not_overwritten(library):
    client, headers, uid = library
    with SessionLocal() as db:
        db.add(StudySet(id='corrupt', user_id=uid, title='Keep', cards='not-json'))
        db.commit()
    response = client.post('/api/extension/cards', headers=headers, json={'set_id': 'corrupt', 'term': 'x', 'definition': 'y'})
    assert response.status_code == 409
    with SessionLocal() as db:
        assert db.get(StudySet, ('corrupt', uid)).cards == 'not-json'


def test_sync_data_returns_revision_for_corrupt_set_instead_of_409(library):
    client, headers, uid = library
    with SessionLocal() as db:
        db.add(StudySet(id='corrupt-sync', user_id=uid, title='Keep', cards='not-json'))
        db.commit()

    response = client.get('/api/sync/data', headers=headers)
    assert response.status_code == 200
    payload = response.json()
    corrupt = next(s for s in payload['sets'] if s['id'] == 'corrupt-sync')
    assert corrupt['cards'] == []
    assert payload['setRevisions']['corrupt-sync']
