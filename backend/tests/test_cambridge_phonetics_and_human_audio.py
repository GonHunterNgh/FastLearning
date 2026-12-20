"""Tests for Cambridge-style IPA normalization, syllabification & free human audio proxy."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services import human_audio_service
from services.cambridge_phonetics import (
    count_syllables_from_ipa,
    normalize_to_cambridge_ipa,
    syllabify_english_word,
)


def test_normalize_to_cambridge_ipa_stress_and_dots():
    assert normalize_to_cambridge_ipa("/ɐbˈændən/", accent="uk", word="abandon") == "/əˈbæn.dən/"
    assert normalize_to_cambridge_ipa("/əˈbændən/", accent="us", word="abandon") == "/əˈbæn.dən/"
    assert normalize_to_cambridge_ipa("/æbdˈɒmɪnəl/", accent="uk", word="abdominal") == "/æbˈdɒm.ɪ.nəl/"
    assert normalize_to_cambridge_ipa("/æbˈdɑmənəɫ/", accent="us", word="abdominal") == "/æbˈdɑ.mə.nəl/"
    assert normalize_to_cambridge_ipa("/ɐbˈaɪd/", accent="uk", word="abide") == "/əˈbaɪd/"
    assert normalize_to_cambridge_ipa("/ɐbˈɪlətˌi/", accent="uk", word="ability") == "/əˈbɪl.ə.ti/"
    assert normalize_to_cambridge_ipa("/ˌækwɪzˈɪʃən/", accent="uk", word="acquisition") == "/ˌæk.wɪˈzɪʃ.ən/"
    assert normalize_to_cambridge_ipa("/kˈʌmftəbəl/", accent="uk", word="comfortable") == "/ˈkʌmf.tə.bəl/"
    assert normalize_to_cambridge_ipa("/ˈkʌmfɚtəbəɫ/", accent="us", word="comfortable") == "/ˈkʌm.fər.tə.bəl/"
    assert normalize_to_cambridge_ipa("/bˈʊk/", accent="uk", word="book") == "/ˈbʊk/"
    assert normalize_to_cambridge_ipa("/kˈæt/", accent="uk", word="cat") == "/ˈkæt/"
    assert normalize_to_cambridge_ipa("/ðə", accent="uk", word="the") == "/ðə/"
    assert normalize_to_cambridge_ipa("/ˈðə/", accent="us", word="the") == "/ðə/"
    assert normalize_to_cambridge_ipa("/ˈprez.ənt/; prɪˈzent/", accent="uk", word="present") == "/ˈprez.ənt/; /prɪˈzent/"
    assert normalize_to_cambridge_ipa("/maʊθ/ (n.); /maʊð/ (v.)", accent="uk", word="mouth") == "/maʊθ/ (n.); /maʊð/ (v.)"
    assert normalize_to_cambridge_ipa("/maʊθ (n); maʊð (v)/", accent="uk", word="mouth") == "/maʊθ/ (n); /maʊð/ (v)"


def test_normalize_to_cambridge_ipa_phrases_and_syllable_count():
    assert normalize_to_cambridge_ipa("/teɪk ɔf/", accent="us") == "/teɪk ɔf/"
    assert count_syllables_from_ipa("/əˈbæn.dən/") == 3
    assert count_syllables_from_ipa("/ˌæk.wɪˈzɪʃ.ən/") == 4
    assert count_syllables_from_ipa("/ˈprez.ənt/; /prɪˈzent/") == 2
    assert count_syllables_from_ipa("/maʊθ/ (n.); /maʊð/ (v.)") == 1
    assert count_syllables_from_ipa("/ðə/") == 1
    assert count_syllables_from_ipa("") == 0


def test_syllabify_english_word():
    assert syllabify_english_word("abandon") == "a·ban·don"
    assert syllabify_english_word("acquisition") == "ac·qui·si·tion"
    assert syllabify_english_word("comfortable") == "com·fort·a·ble"
    assert syllabify_english_word("ability") == "a·bil·i·ty"
    assert syllabify_english_word("schedule") == "sched·ule"
    assert syllabify_english_word("being") == "be·ing"
    assert syllabify_english_word("poem") == "po·em"
    assert syllabify_english_word("the") == "the"
    assert syllabify_english_word("take off") == "take off"
    assert syllabify_english_word("") == ""


def test_to_wikimedia_mp3_url():
    assert (
        human_audio_service.to_wikimedia_mp3_url(
            "https://upload.wikimedia.org/wikipedia/commons/d/dd/En-us-abandon.ogg?utm_source=commons"
        )
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/d/dd/En-us-abandon.ogg/En-us-abandon.ogg.mp3"
    )
    assert (
        human_audio_service.to_wikimedia_mp3_url(
            "https://upload.wikimedia.org/wikipedia/commons/a/ab/LL-Q1860_%28eng%29-Vealhurl-present.wav"
        )
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/LL-Q1860_%28eng%29-Vealhurl-present.wav/LL-Q1860_%28eng%29-Vealhurl-present.wav.mp3"
    )
    assert (
        human_audio_service.to_wikimedia_mp3_url(
            "https://upload.wikimedia.org/wikipedia/commons/1/12/En-uk-test.mp3?foo=bar"
        )
        == "https://upload.wikimedia.org/wikipedia/commons/1/12/En-uk-test.mp3"
    )
    assert human_audio_service.to_wikimedia_mp3_url("http://upload.wikimedia.org/wikipedia/commons/d/dd/a.ogg") is None
    assert human_audio_service.to_wikimedia_mp3_url("https://evil.example.com/wikipedia/commons/d/dd/a.ogg") is None


def test_select_best_human_audio_url_strict_accent_and_pos():
    present_cands = [
        ("File:en-us-present-adjective.ogg", "https://upload.wikimedia.org/wikipedia/commons/1/11/En-us-present-adjective.ogg"),
        ("File:en-us-present-verb1.ogg", "https://upload.wikimedia.org/wikipedia/commons/2/22/En-us-present-verb1.ogg"),
        ("File:LL-Q1860 (eng)-Vealhurl-present.wav", "https://upload.wikimedia.org/wikipedia/commons/3/33/LL-Q1860_present.wav"),
        ("File:en-au-present.ogg", "https://upload.wikimedia.org/wikipedia/commons/4/44/En-au-present.ogg"),
        ("File:en-uk-present.ogg", "http://upload.wikimedia.org/wikipedia/commons/5/55/En-uk-present.ogg"),  # non-https rejected
        ("File:en-uk-present.ogg", "https://evil.example.com/wikipedia/commons/5/55/En-uk-present.ogg"),  # bad host rejected
    ]
    # Strict UK rejects US, AU, LL-Q1860, non-https, bad host
    assert human_audio_service.select_best_human_audio_url(present_cands, accent="uk", word="present") is None
    assert (
        human_audio_service.select_best_human_audio_url(present_cands, accent="us", pos="v", word="present")
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/2/22/En-us-present-verb1.ogg/En-us-present-verb1.ogg.mp3"
    )
    assert (
        human_audio_service.select_best_human_audio_url(present_cands, accent="us", pos="adj", word="present")
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/11/En-us-present-adjective.ogg/En-us-present-adjective.ogg.mp3"
    )

    # Phrase files like 'File:En-uk-a sheep.ogg' must NOT match single word 'sheep'
    sheep_cands = [
        ("File:En-uk-a sheep.ogg", "https://upload.wikimedia.org/wikipedia/commons/a/aa/En-uk-a_sheep.ogg"),
        ("File:LL-Q1860 (eng)-NaomiAmethyst-sheep.wav", "https://upload.wikimedia.org/wikipedia/commons/b/bb/LL-Q1860-sheep.wav"),
    ]
    assert human_audio_service.select_best_human_audio_url(sheep_cands, accent="uk", word="sheep") is None
    assert (
        human_audio_service.select_best_human_audio_url(sheep_cands, accent="any", word="sheep")
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/b/bb/LL-Q1860-sheep.wav/LL-Q1860-sheep.wav.mp3"
    )

    the_cands = [
        ("File:en-uk-the-stressed.ogg", "https://upload.wikimedia.org/wikipedia/commons/1/1a/En-uk-the-stressed.ogg"),
        ("File:en-us-the-stressed.ogg", "https://upload.wikimedia.org/wikipedia/commons/1/1b/En-us-the-stressed.ogg"),
        ("File:en-us-the-unstressed.ogg", "https://upload.wikimedia.org/wikipedia/commons/1/1c/En-us-the-unstressed.ogg"),
    ]
    assert (
        human_audio_service.select_best_human_audio_url(the_cands, accent="us", word="the")
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/1c/En-us-the-unstressed.ogg/En-us-the-unstressed.ogg.mp3"
    )
    assert (
        human_audio_service.select_best_human_audio_url(the_cands, accent="uk", word="the")
        == "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/1a/En-uk-the-stressed.ogg/En-uk-the-stressed.ogg.mp3"
    )


class _FakeStreamCtx:
    def __init__(self, resp):
        self._resp = resp

    async def __aenter__(self):
        return self._resp

    async def __aexit__(self, exc_type, exc, tb):
        return False


def _make_stream_resp(status_code: int, url: str, content: bytes):
    resp = MagicMock()
    resp.status_code = status_code
    resp.url = url

    async def _aiter_bytes(chunk_size=16384):
        for i in range(0, len(content), chunk_size):
            yield content[i:i + chunk_size]

    resp.aiter_bytes = _aiter_bytes
    return _FakeStreamCtx(resp)


def test_human_audio_service_cache_hit_and_miss(tmp_path: Path, monkeypatch):
    import config

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    human_audio_service.clear_miss_cache()

    fake_mp3 = b"ID3" + b"\x00" * 512
    meta_resp = MagicMock()
    meta_resp.status_code = 200
    meta_resp.json.return_value = {
        "query": {
            "pages": {
                "1": {
                    "title": "File:en-uk-schedule.ogg",
                    "imageinfo": [{"url": "https://upload.wikimedia.org/wikipedia/commons/a/b/En-uk-schedule.ogg"}],
                }
            }
        }
    }
    audio_ctx = _make_stream_resp(
        200,
        "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/b/En-uk-schedule.ogg/En-uk-schedule.ogg.mp3",
        fake_mp3,
    )

    mock_client = MagicMock()
    mock_client.get = AsyncMock(return_value=meta_resp)
    mock_client.stream = MagicMock(return_value=audio_ctx)

    with patch.object(human_audio_service, "_get_http_client", return_value=mock_client):
        res1 = asyncio.run(human_audio_service.fetch_or_get_human_audio("schedule", accent="uk"))
        assert res1 is not None
        path1, hit1 = res1
        assert hit1 is False
        assert path1.is_file()
        assert path1.read_bytes() == fake_mp3

        # Shared audio_serve ledger counts human/ files inside total AUDIO_CACHE_DIR usage
        from services.audio_serve import get_audio_cache_stats
        stats = get_audio_cache_stats(tmp_path)
        assert stats["audio_files"] == 1
        assert stats["audio_bytes"] == len(fake_mp3)

        # Second call hits disk cache without any HTTP request
        res2 = asyncio.run(human_audio_service.fetch_or_get_human_audio("schedule", accent="uk"))
        assert res2 is not None
        path2, hit2 = res2
        assert hit2 is True
        assert path2 == path1
        assert mock_client.get.await_count == 1
        assert mock_client.stream.call_count == 1

        # Missing accent populates negative miss cache -> no repeat lookup
        miss_resp = MagicMock()
        miss_resp.status_code = 200
        miss_resp.json.return_value = {
            "query": {
                "pages": {
                    "2": {
                        "title": "File:en-us-abandon.ogg",
                        "imageinfo": [{"url": "https://upload.wikimedia.org/wikipedia/commons/d/dd/En-us-abandon.ogg"}],
                    }
                }
            }
        }
        mock_client.get = AsyncMock(return_value=miss_resp)
        assert asyncio.run(human_audio_service.fetch_or_get_human_audio("abandon", accent="uk")) is None
        assert asyncio.run(human_audio_service.fetch_or_get_human_audio("abandon", accent="uk")) is None
        assert mock_client.get.await_count == 1

        # Upstream 503 raises UpstreamAudioError and does NOT poison miss cache
        err_resp = MagicMock()
        err_resp.status_code = 503
        mock_client.get = AsyncMock(return_value=err_resp)
        with pytest.raises(human_audio_service.UpstreamAudioError):
            asyncio.run(human_audio_service.fetch_or_get_human_audio("transientword", accent="uk"))


def test_human_audio_service_rejects_non_mp3_and_oversize_stream(tmp_path: Path, monkeypatch):
    import config

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    human_audio_service.clear_miss_cache()

    meta_resp = MagicMock()
    meta_resp.status_code = 200
    meta_resp.json.return_value = {
        "query": {
            "pages": {
                "1": {
                    "title": "File:en-uk-test.ogg",
                    "imageinfo": [{"url": "https://upload.wikimedia.org/wikipedia/commons/a/b/En-uk-test.ogg"}],
                }
            }
        }
    }
    bad_ctx = _make_stream_resp(
        200,
        "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/b/En-uk-test.ogg/En-uk-test.ogg.mp3",
        b"OggS" + b"\x00" * 512,
    )

    mock_client = MagicMock()
    mock_client.get = AsyncMock(return_value=meta_resp)
    mock_client.stream = MagicMock(return_value=bad_ctx)

    with patch.object(human_audio_service, "_get_http_client", return_value=mock_client):
        assert asyncio.run(human_audio_service.fetch_or_get_human_audio("test", accent="uk")) is None

    # Oversize stream is aborted cleanly and rejected
    oversize_ctx = _make_stream_resp(
        200,
        "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/b/En-uk-test.ogg/En-uk-test.ogg.mp3",
        b"ID3" + b"\x00" * (human_audio_service.MAX_AUDIO_BYTES + 1024),
    )
    meta_big = MagicMock()
    meta_big.status_code = 200
    meta_big.json.return_value = {
        "query": {
            "pages": {
                "1": {
                    "title": "File:en-uk-bigword.ogg",
                    "imageinfo": [{"url": "https://upload.wikimedia.org/wikipedia/commons/a/b/En-uk-bigword.ogg"}],
                }
            }
        }
    }
    mock_client.get = AsyncMock(return_value=meta_big)
    mock_client.stream = MagicMock(return_value=oversize_ctx)
    with patch.object(human_audio_service, "_get_http_client", return_value=mock_client):
        assert asyncio.run(human_audio_service.fetch_or_get_human_audio("bigword", accent="uk")) is None


def test_dict_human_audio_endpoint(tmp_path: Path, monkeypatch):
    from main import app

    fake_file = tmp_path / "uk_any_sheep.mp3"
    fake_file.write_bytes(b"ID3" + b"\x00" * 512)

    client = TestClient(app)

    # Rejects multi-word phrases & invalid chars
    assert client.get("/api/dict/human-audio?word=hello+world&accent=uk").status_code == 400
    assert client.get("/api/dict/human-audio?word=../etc/passwd&accent=uk").status_code == 400

    with patch("routes.dictionary_routes.fetch_or_get_human_audio", new=AsyncMock(return_value=(fake_file, True))):
        resp = client.get("/api/dict/human-audio?word=sheep&accent=uk")
        assert resp.status_code == 200
        assert resp.headers["content-type"] == "audio/mpeg"
        assert resp.headers["x-audio-source"] == "human-wiktionary"
        assert resp.headers["x-audio-cached"] == "true"

    with patch("routes.dictionary_routes.fetch_or_get_human_audio", new=AsyncMock(return_value=None)):
        assert client.get("/api/dict/human-audio?word=nonexistentwordxyz&accent=uk").status_code == 404

    with patch(
        "routes.dictionary_routes.fetch_or_get_human_audio",
        new=AsyncMock(side_effect=human_audio_service.UpstreamAudioError("timeout")),
    ):
        assert client.get("/api/dict/human-audio?word=timeoutword&accent=uk").status_code == 503


def test_phonetics_validation_rejects_bad_word():
    with pytest.raises(ValueError):
        human_audio_service.normalize_word("two words")
    with pytest.raises(ValueError):
        human_audio_service.normalize_word("../secret")
