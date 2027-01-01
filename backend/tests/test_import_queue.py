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

    with patch("services.import_queue.get_cached_quizlet_set", return_value=mock_result):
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

def test_api_enqueue_and_status_endpoints():
    from auth import create_access_token
    client = TestClient(app)
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Enqueue valid Quizlet URL (cache-only queue accepts request)
    resp = client.post("/api/import-quizlet/enqueue", json={
        "url": "https://quizlet.com/77777/ielts-vocab-flash-cards/",
        "auto_ipa": True
    }, headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["success"] is True
    assert "job_id" in data
    assert data["status"] in ["queued", "processing", "completed", "failed"]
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
async def test_import_queue_cache_miss_fails_gracefully():
    queue_mgr = ImportQueueManager()
    queue_mgr.start_worker()

    with patch("services.import_queue.get_cached_quizlet_set", return_value=None):
        j1 = await queue_mgr.enqueue("https://quizlet.com/88888/uncached-flash-cards/")

        for _ in range(30):
            await asyncio.sleep(0.05)
            s1 = queue_mgr.get_status(j1["job_id"])
            if s1 and s1["status"] == "failed":
                break

        s1 = queue_mgr.get_status(j1["job_id"])
        assert s1["status"] == "failed"
        assert "Extension" in s1["error"]

    await queue_mgr.stop_worker()
