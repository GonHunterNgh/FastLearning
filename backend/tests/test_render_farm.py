import os
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.NamedTemporaryFile(suffix='.db', delete=False).name}"

from fastapi.testclient import TestClient

from database import Base, engine, SessionLocal
import models
from main import app

Base.metadata.create_all(bind=engine)

client = TestClient(app)


def _db():
    return SessionLocal()


def test_audio_cache_crud():
    db = _db()
    try:
        row = models.AudioCache(cache_key="abc", voice="en-GB-SoniaNeural", text="hi",
                                rate="0%", pitch="0%", mp3=b"\xff\xf3fake", origin="azure")
        db.add(row)
        db.commit()
        assert db.get(models.AudioCache, "abc").mp3 == b"\xff\xf3fake"
    finally:
        db.close()


def test_render_job_defaults():
    db = _db()
    try:
        j = models.RenderJob(cache_key="k1", text="hello", voice="en-GB-SoniaNeural",
                             rate="0%", pitch="0%")
        db.add(j)
        db.commit()
        assert db.get(models.RenderJob, "k1").status == "pending"
    finally:
        db.close()
