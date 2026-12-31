import asyncio
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from main import app
from services.import_queue import ImportQueueManager
from services.quizlet_scraper import QuizletScrapeResult


@pytest.mark.asyncio
async def test_import_queue_enqueue_and_fifo_positions():
    queue_mgr = ImportQueueManager()
    
    # Enqueue 3 jobs
    j1 = await queue_mgr.enqueue("https://quizlet.com/11111/set-one-flash-cards/")
    j2 = await queue_mgr.enqueue("https://quizlet.com/22222/set-two-flash-cards/")
    j3 = await queue_mgr.enqueue("https://quizlet.com/33333/set-three-flash-cards/")

    assert j1["position"] == 1
    assert j2["position"] == 2
    assert j3["position"] == 3

    assert j1["status"] == "queued"
    assert j2["status"] == "queued"
    assert j3["status"] == "queued"

    # ETA increases with queue position
    assert j1["eta_seconds"] < j2["eta_seconds"]
    assert j2["eta_seconds"] < j3["eta_seconds"]

    # Test status lookup
    s1 = queue_mgr.get_status(j1["job_id"])
    assert s1 is not None
    assert s1["job_id"] == j1["job_id"]
    assert s1["position"] == 1

@pytest.mark.asyncio
async def test_import_queue_cancel():
    queue_mgr = ImportQueueManager()
    j1 = await queue_mgr.enqueue("https://quizlet.com/44444/set-four-flash-cards/")
    j2 = await queue_mgr.enqueue("https://quizlet.com/55555/set-five-flash-cards/")

    # Cancel j1
    cancelled = await queue_mgr.cancel(j1["job_id"])
    assert cancelled is True

    s1 = queue_mgr.get_status(j1["job_id"])
    assert s1["status"] == "cancelled"

    # After cancelling j1, j2 should shift forward to position 1
    s2 = queue_mgr.get_status(j2["job_id"])
    assert s2["position"] == 1

@pytest.mark.asyncio
async def test_import_queue_worker_execution():
    queue_mgr = ImportQueueManager()
    queue_mgr.start_worker()

    mock_result = QuizletScrapeResult(
        title="IELTS Core Test",
        terms=[
            {"term": "diligent (adj)", "definition": "chăm chỉ cần cù", "ipa": ""},
            {"term": "pragmatic (adj)", "definition": "thực tế", "ipa": ""},
        ]
    )

    with patch("services.import_queue.scrape_quizlet_url", return_value=mock_result):
        with patch("services.import_queue.get_batch_ipa", return_value={"diligent (adj)": "/ˈdɪl.ə.dʒənt/", "pragmatic (adj)": "/præɡˈmæt.ɪk/"}):
            j = await queue_mgr.enqueue("https://quizlet.com/66666/set-six-flash-cards/", auto_ipa=True)
            job_id = j["job_id"]

            # Wait briefly for worker to pick up and complete
            for _ in range(30):
                await asyncio.sleep(0.1)
                st = queue_mgr.get_status(job_id)
                if st and st["status"] == "completed":
                    break

            final_status = queue_mgr.get_status(job_id)
            assert final_status["status"] == "completed"
            assert final_status["result"] is not None
            assert final_status["result"]["title"] == "IELTS Core Test"
            assert final_status["result"]["count"] == 2
            assert final_status["result"]["quizlet_id"] == "66666"
            # Verify auto IPA was attached
            assert final_status["result"]["terms"][0]["ipa"] == "/ˈdɪl.ə.dʒənt/"

    await queue_mgr.stop_worker()

def test_api_enqueue_and_status_endpoints(monkeypatch):
    from auth import create_access_token
    client = TestClient(app)
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {"Authorization": f"Bearer {token}"}

    # 0. By default server-side Quizlet scraping is disabled (410 Gone, Extension-only policy)
    monkeypatch.delenv("ENABLE_SERVER_QUIZLET_SCRAPER", raising=False)
    disabled_resp = client.post("/api/import-quizlet/enqueue", json={
        "url": "https://quizlet.com/77777/ielts-vocab-flash-cards/",
        "auto_ipa": True
    }, headers=headers)
    assert disabled_resp.status_code == 410

    # Enable opt-in flag to verify internal queue behavior
    monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", "1")

    # 1. Enqueue valid Quizlet URL
    resp = client.post("/api/import-quizlet/enqueue", json={
        "url": "https://quizlet.com/77777/ielts-vocab-flash-cards/",
        "auto_ipa": True
    }, headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["success"] is True
    assert "job_id" in data
    assert data["status"] in ["queued", "processing", "completed"]
    assert "eta_seconds" in data
    assert "position" in data
    job_id = data["job_id"]

    # 2. Poll Status
    status_resp = client.get(f"/api/import-quizlet/status/{job_id}", headers=headers)
    assert status_resp.status_code == 200
    st_data = status_resp.json()
    assert st_data["success"] is True
    assert st_data["job_id"] == job_id
    assert "progress_msg" in st_data

    # 3. Reject SSRF / Malformed URL
    bad_resp = client.post("/api/import-quizlet/enqueue", json={
        "url": "http://127.0.0.1:8000/internal",
        "auto_ipa": True
    }, headers=headers)
    assert bad_resp.status_code == 400


@pytest.mark.asyncio
async def test_import_job_timeout_releases_worker(monkeypatch):
    import services.import_queue as iq
    assert hasattr(iq, "IMPORT_JOB_TIMEOUT_SEC"), "chưa có timeout"
    monkeypatch.setattr(iq, "IMPORT_JOB_TIMEOUT_SEC", 0.05)

    queue_mgr = ImportQueueManager()
    queue_mgr.start_worker()

    async def _slow_scrape(url, *args, **kwargs):
        await asyncio.sleep(1.0)
        return QuizletScrapeResult(title="Slow", terms=[{"term": "a", "definition": "b"}])

    fast_result = QuizletScrapeResult(
        title="Fast",
        terms=[{"term": "quick", "definition": "nhanh"}]
    )

    call_count = 0
    async def _mock_scrape(url, *args, **kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return await _slow_scrape(url)
        return fast_result

    with patch("services.import_queue.scrape_quizlet_url", side_effect=_mock_scrape):
        j1 = await queue_mgr.enqueue("https://quizlet.com/88888/slow-flash-cards/")
        j2 = await queue_mgr.enqueue("https://quizlet.com/99999/fast-flash-cards/")

        for _ in range(40):
            await asyncio.sleep(0.05)
            s1 = queue_mgr.get_status(j1["job_id"])
            s2 = queue_mgr.get_status(j2["job_id"])
            if s1 and s1["status"] == "failed" and s2 and s2["status"] == "completed":
                break

        s1 = queue_mgr.get_status(j1["job_id"])
        s2 = queue_mgr.get_status(j2["job_id"])

        assert s1["status"] == "failed"
        assert f"Quá {iq.IMPORT_JOB_TIMEOUT_SEC}s chưa cào xong" in s1["error"]
        assert s2["status"] == "completed"
        assert s2["result"]["title"] == "Fast"

    await queue_mgr.stop_worker()
