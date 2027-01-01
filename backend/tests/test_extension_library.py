import json
from datetime import UTC, datetime

import pytest
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app
from models import DeletedFolder, DeletedSet, Folder, StudySet
from routes import extension_routes
from sqlalchemy import create_engine, inspect, text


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
    expected = {'set-guest-trial', 'set-guest-fun-daily', 'set-voice-trial'}
    assert {s['id'] for s in first.json()['sets']} == expected
    assert sum(s['cards'] for s in first.json()['sets']) == 27
    with SessionLocal() as db:
        sample = db.get(StudySet, ('set-voice-trial', uid))
        sample.cards = json.dumps([{'id': 'edited', 'term': 'custom', 'definition': 'my edit'}])
        db.commit()
    second = client.post('/api/extension/bootstrap', headers=headers).json()
    assert len(second['sets']) == 3
    assert next(s for s in second['sets'] if s['id'] == 'set-voice-trial')['cards'] == 1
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
    assert first['setTitle'] == 'Từ lưu nhanh'
    assert first['setCardCount'] == 1
    assert first['stats']['todayAdded'] >= 1
    assert first['stats']['retained'] == 1
    duplicate = client.post('/api/extension/cards', headers=headers, json=payload).json()
    assert duplicate['duplicate'] is True
    assert duplicate['cardId'] == first['cardId']
    assert duplicate['stats'] == first['stats']
    with SessionLocal() as db:
        folder = db.get(Folder, (first['folderId'], uid))
        assert folder.name == 'Sổ tay Extension'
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
        db.add(DeletedFolder(user_id=uid, folder_id=first['folderId'], name='Sổ tay Extension', set_ids='[]'))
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
    client, headers, _uid = library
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
            ExtensionImport(user_id=uid, card_id='before', set_id='missing', created_at=datetime(2026, 11, 14, 16, 59, tzinfo=UTC)),
            ExtensionImport(user_id=uid, card_id='after', set_id='missing', created_at=datetime(2026, 11, 14, 17, 1, tzinfo=UTC)),
        ])
        db.commit()
        result = import_stats(db, uid, datetime(2026, 11, 14, 18, tzinfo=UTC))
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

        stats = default_library.import_stats(db, uid, datetime(2026, 11, 14, 18, tzinfo=UTC))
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


def _capture_study_set_queries(fn):
    from database import engine
    from sqlalchemy import event

    queries = []

    def before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
        normalized = statement.lstrip().upper()
        if normalized.startswith('SELECT') and 'study_sets' in statement.lower():
            queries.append(statement)

    event.listen(engine, 'before_cursor_execute', before_cursor_execute)
    try:
        return fn(), queries
    finally:
        event.remove(engine, 'before_cursor_execute', before_cursor_execute)


def test_import_stats_empty_imports_skips_study_set_query(library):
    from services.default_library import import_stats

    _, _, uid = library
    with SessionLocal() as db:
        db.add(StudySet(id='unused-set', user_id=uid, title='Unused', cards='not-json'))
        db.commit()

        stats, queries = _capture_study_set_queries(lambda: import_stats(db, uid))
        assert stats['todayAdded'] == 0
        assert stats['retained'] == 0
        assert queries == []


def test_import_stats_backfills_legacy_rows_once_and_skips_second_full_scan(library):
    from models import ExtensionImport
    from services.default_library import import_stats

    _, _, uid = library
    now = datetime(2026, 11, 14, 18, tzinfo=UTC)
    with SessionLocal() as db:
        db.add_all([
            StudySet(id='legacy-live-set', user_id=uid, title='Live', cards=json.dumps([{'id': 'legacy-live'}])),
            StudySet(id='unrelated-set', user_id=uid, title='Unrelated', cards='[]'),
            ExtensionImport(user_id=uid, card_id='legacy-live', set_id=None, created_at=now),
            ExtensionImport(user_id=uid, card_id='legacy-deleted', set_id=None, created_at=now),
        ])
        db.commit()
        first = import_stats(db, uid, now)
        assert first['todayAdded'] == 2
        assert first['retained'] == 1

    with SessionLocal() as db:
        rows = {r.card_id: r.set_id for r in db.query(ExtensionImport).filter_by(user_id=uid).all()}
        assert rows == {'legacy-live': 'legacy-live-set', 'legacy-deleted': ''}
        unrelated = db.get(StudySet, ('unrelated-set', uid))
        unrelated.cards = 'not-json'
        db.commit()

    with SessionLocal() as db:
        second, queries = _capture_study_set_queries(lambda: import_stats(db, uid, now))
        assert second['todayAdded'] == 2
        assert second['retained'] == 1
        assert len(queries) == 1


def test_import_stats_with_only_orphaned_backfilled_rows_skips_study_sets_query(library):
    from models import ExtensionImport
    from services.default_library import import_stats

    _, _, uid = library
    now = datetime(2026, 11, 14, 18, tzinfo=UTC)
    with SessionLocal() as db:
        db.add_all([
            StudySet(id='other-set', user_id=uid, title='Other', cards='[]'),
            ExtensionImport(user_id=uid, card_id='gone-card', set_id=None, created_at=now),
        ])
        db.commit()
        first = import_stats(db, uid, now)
        assert first['todayAdded'] == 1
        assert first['retained'] == 0

    with SessionLocal() as db:
        other = db.get(StudySet, ('other-set', uid))
        other.cards = 'not-json'
        db.commit()

    with SessionLocal() as db:
        second, queries = _capture_study_set_queries(lambda: import_stats(db, uid, now))
        assert second['todayAdded'] == 1
        assert second['retained'] == 0
        assert queries == []


def test_extension_sets_reuses_preloaded_sets_without_second_study_set_query(library):
    from models import ExtensionImport

    client, headers, uid = library
    with SessionLocal() as db:
        db.add_all([
            StudySet(id='set-extension-import', user_id=uid, title='import', cards=json.dumps([{'id': 'c1'}])),
            StudySet(id='set-other', user_id=uid, title='Other', cards='[]'),
            ExtensionImport(user_id=uid, card_id='c1', set_id=None),
        ])
        db.commit()

    res1, queries1 = _capture_study_set_queries(lambda: client.get('/api/extension/sets', headers=headers))
    assert res1.status_code == 200
    assert res1.json()['stats']['retained'] == 1
    assert len(queries1) == 1

    with SessionLocal() as db:
        row = db.query(ExtensionImport).filter_by(user_id=uid, card_id='c1').one()
        assert row.set_id == 'set-extension-import'
        other = db.get(StudySet, ('set-other', uid))
        other.cards = 'not-json'
        db.commit()

    res2, queries2 = _capture_study_set_queries(lambda: client.get('/api/extension/sets', headers=headers))
    assert res2.status_code == 200
    assert res2.json()['stats']['retained'] == 1
    assert len(queries2) == 1


def test_extension_card_save_reuses_in_memory_cards_and_reflects_db_mutations(library):
    client, headers, uid = library
    first = client.post('/api/extension/cards', headers=headers, json={'term': 'alpha', 'definition': 'mot'}).json()
    assert first['stats']['retained'] == 1

    second_res, queries = _capture_study_set_queries(
        lambda: client.post('/api/extension/cards', headers=headers, json={'set_id': first['setId'], 'term': 'beta', 'definition': 'hai'})
    )
    assert second_res.status_code == 200
    second = second_res.json()
    assert second['stats']['retained'] == 2
    assert len(queries) == 1

    with SessionLocal() as db:
        target = db.get(StudySet, (first['setId'], uid))
        target.cards = '[]'
        db.commit()

    after_mutation = client.get('/api/extension/sets', headers=headers).json()
    assert after_mutation['stats']['retained'] == 0


def test_import_stats_skips_reparsing_unchanged_cards_and_updates_on_db_edit(library, monkeypatch):
    from models import ExtensionImport
    from services import default_library

    _, _, uid = library
    now = datetime(2026, 11, 14, 18, tzinfo=UTC)
    with SessionLocal() as db:
        db.add_all([
            StudySet(id='cached-set', user_id=uid, title='Cached', cards=json.dumps([{'id': 'k1'}])),
            ExtensionImport(user_id=uid, card_id='k1', set_id='cached-set', created_at=now),
        ])
        db.commit()

    cache_fn = getattr(default_library, '_card_ids_from_json', None)
    if cache_fn is not None:
        cache_fn.cache_clear()
    parse_calls = 0
    original_read_list = default_library.read_list

    def counting_read_list(value):
        nonlocal parse_calls
        parse_calls += 1
        return original_read_list(value)

    monkeypatch.setattr(default_library, 'read_list', counting_read_list)

    with SessionLocal() as db:
        first, queries = _capture_study_set_queries(lambda: default_library.import_stats(db, uid, now))
        assert first['retained'] == 1
        assert parse_calls == 1
        assert len(queries) == 1
        assert 'study_sets.title' not in queries[0].lower()

    with SessionLocal() as db:
        second = default_library.import_stats(db, uid, now)
        assert second['retained'] == 1
        assert parse_calls == 1

    with SessionLocal() as db:
        s = db.get(StudySet, ('cached-set', uid))
        s.cards = '[]'
        db.commit()

    with SessionLocal() as db:
        third = default_library.import_stats(db, uid, now)
        assert third['retained'] == 0
        assert parse_calls == 2


def test_extension_card_save_with_multiple_imported_sets_queries_only_missing_set(library):
    from models import ExtensionImport

    client, headers, uid = library
    with SessionLocal() as db:
        db.add_all([
            StudySet(id='set-main', user_id=uid, title='Main', cards='[]'),
            StudySet(id='set-other-imported', user_id=uid, title='Other Imported', cards=json.dumps([{'id': 'other-1'}])),
            StudySet(id='set-unrelated-corrupt', user_id=uid, title='Unrelated', cards='not-json'),
            ExtensionImport(user_id=uid, card_id='other-1', set_id='set-other-imported'),
        ])
        db.commit()

    res, queries = _capture_study_set_queries(
        lambda: client.post('/api/extension/cards', headers=headers, json={'set_id': 'set-main', 'term': 'gamma', 'definition': 'ba'})
    )
    assert res.status_code == 200
    assert res.json()['stats']['retained'] == 2
    # 1 SELECT in add_extension_card (db.get) + 1 column-only SELECT for 'set-other-imported' in import_stats
    assert len(queries) == 2
    assert 'study_sets.id in' in queries[1].lower()
    assert 'study_sets.title' not in queries[1].lower()

    with SessionLocal() as db:
        other = db.get(StudySet, ('set-other-imported', uid))
        other.cards = '[]'
        db.commit()

    res2 = client.post('/api/extension/cards', headers=headers, json={'set_id': 'set-main', 'term': 'delta', 'definition': 'bon'})
    assert res2.status_code == 200
    assert res2.json()['stats']['retained'] == 2


def test_extension_import_set_cleans_cards_deduplicates_title_and_skips_global_cache(library):
    from models import QuizletCache

    client, headers, uid = library
    qid = "888777666"
    with SessionLocal() as db:
        db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
        db.commit()
        cache_before = db.query(QuizletCache).count()

    payload = {
        "title": "TOEIC Core Vocabulary",
        "source_url": f"https://quizlet.com/vn/{qid}/toeic-core-flash-cards/",
        "cards": [
            {
                "term": "abundant",
                "definition": "dồi dào (adj) | Ví dụ: We have abundant evidence.",
            },
            {
                "term": "mentor",
                "definition": "người cố vấn",
                "example": "She is my mentor.",
                "example_vi": "Cô ấy là người cố vấn của tôi.",
                "pos": "n",
                "ipa": "/ˈmentɔːr/",
            },
        ],
    }

    first = client.post("/api/extension/import-set", headers=headers, json=payload)
    assert first.status_code == 200
    body1 = first.json()
    assert body1["ok"] is True
    assert body1["set"]["title"] == "TOEIC Core Vocabulary"
    assert body1["set"]["cards"] == 2
    assert len(body1["set"]["folderIds"]) == 1
    assert body1["url"] == f"/home?set={body1['set']['id']}"

    with SessionLocal() as db:
        folder = db.get(Folder, (body1["set"]["folderIds"][0], uid))
        assert folder is not None
        assert folder.name == "Sổ tay Extension"
        assert body1["set"]["id"] in json.loads(folder.set_ids)

        saved_set = db.get(StudySet, (body1["set"]["id"], uid))
        assert saved_set is not None
        saved_cards = json.loads(saved_set.cards)
        assert len(saved_cards) == 2
        assert saved_cards[0]["term"] == "abundant"
        assert saved_cards[0]["definition"] == "dồi dào"
        assert saved_cards[0]["pos"] == "adj"
        assert saved_cards[0]["example"] == "We have abundant evidence."
        assert saved_cards[0]["ipa"]
        assert saved_cards[0]["id"].startswith("c-ext-")

        assert saved_cards[1]["term"] == "mentor"
        assert saved_cards[1]["example"] == "She is my mentor."
        assert saved_cards[1]["example_vi"] == "Cô ấy là người cố vấn của tôi."
        assert saved_cards[1]["pos"] == "n"
        assert saved_cards[1]["ipa"] == "/ˈmentɔːr/"

    second = client.post("/api/extension/import-set", headers=headers, json=payload)
    assert second.status_code == 200
    body2 = second.json()
    assert body2["set"]["title"] == "TOEIC Core Vocabulary (2)"
    assert body2["set"]["id"] != body1["set"]["id"]

    with SessionLocal() as db:
        cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
        assert cached is not None
        assert cached.title == "TOEIC Core Vocabulary"
        assert db.query(QuizletCache).count() == cache_before + 1
