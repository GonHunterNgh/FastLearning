from datetime import datetime, timezone
from sqlalchemy import Column, Integer, BigInteger, String, Boolean, DateTime, Text, ForeignKey, LargeBinary, UniqueConstraint, Index
from sqlalchemy.orm import relationship
from database import Base, engine

def utcnow():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=True, default="")
    full_name = Column(String(100), nullable=False, default="")
    email = Column(String(255), unique=True, index=True, nullable=True)
    google_sub = Column(String(128), unique=True, index=True, nullable=True)
    avatar_url = Column(String(500), nullable=True)
    auth_provider = Column(String(20), nullable=False, default="local") # "google" | "local"
    privacy_accepted_at = Column(DateTime, nullable=True)
    privacy_version = Column(String(20), nullable=True, default="v1.0")
    role = Column(String(20), nullable=False, default="user") # "admin" | "user"
    is_approved = Column(Boolean, nullable=False, default=False)
    token_version = Column(Integer, default=0, nullable=False)
    must_change_password = Column(Boolean, nullable=False, default=False)
    class_name = Column(String(50), nullable=True, default="Lớp A")
    reminder_time = Column(String(10), nullable=True, default="20:00") # "HH:MM", default 20:00 (primary/first slot)
    reminder_times = Column(String(32), nullable=True, default=None) # "HH:MM,HH:MM,HH:MM" (up to 3 slots/day)
    last_reminder_sent_date = Column(String(10), nullable=True) # "YYYY-MM-DD"
    last_reminder_sent_slots = Column(String(64), nullable=True) # "YYYY-MM-DD|HH:MM,HH:MM"
    created_at = Column(DateTime, default=utcnow)

    extension_imports = relationship('ExtensionImport', back_populates='user', cascade='all, delete-orphan')
    sets = relationship("StudySet", back_populates="owner", cascade="all, delete-orphan")
    folders = relationship("Folder", back_populates="owner", cascade="all, delete-orphan")
    activity_logs = relationship("UserActivityLog", back_populates="user", cascade="all, delete-orphan")
    push_subscriptions = relationship("PushSubscription", back_populates="user", cascade="all, delete-orphan")
    feedbacks = relationship("Feedback", back_populates="user", cascade="all, delete-orphan")
    study_preference = relationship("StudyPreference", back_populates="user", uselist=False, cascade="all, delete-orphan")


class StudyPreference(Base):
    __tablename__ = "study_preferences"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    daily_new_limit = Column(Integer, nullable=False, default=20)

    user = relationship("User", back_populates="study_preference")

class ExtensionImport(Base):
    __tablename__ = 'extension_imports'
    __table_args__ = (
        UniqueConstraint('user_id', 'card_id'),
        Index('ix_extension_import_user_date', 'user_id', 'created_at'),
        Index('ix_extension_import_user_set', 'user_id', 'set_id'),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    card_id = Column(String(100), nullable=False)
    # Nullable for imports created before the set-aware stats migration.
    set_id = Column(String(100), nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    user = relationship('User', back_populates='extension_imports')


class StudySet(Base):
    __tablename__ = "study_sets"

    id = Column(String(100), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True, nullable=False, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True, default="")
    cards = Column(Text, nullable=False, default="[]") # JSON string of cards
    is_shared = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    owner = relationship("User", back_populates="sets")

class Folder(Base):
    __tablename__ = "folders"

    id = Column(String(100), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True, nullable=False, index=True)
    name = Column(String(100), nullable=False)
    color = Column(String(30), nullable=True, default="#4255ff")
    set_ids = Column(Text, nullable=False, default="[]") # JSON string of set ids
    created_at = Column(DateTime, default=utcnow)

    owner = relationship("User", back_populates="folders")

class QuizletCache(Base):
    __tablename__ = "quizlet_cache"

    quizlet_id = Column(String(50), primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    terms = Column(Text, nullable=False) # JSON string of terms
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

class AudioCache(Base):
    __tablename__ = "audio_cache"

    cache_key = Column(String(32), primary_key=True, index=True) # md5(text_voice_rate_pitch)
    voice = Column(String(100), nullable=False)
    text = Column(Text, nullable=False)
    rate = Column(String(10), nullable=False, default="0%")
    pitch = Column(String(10), nullable=False, default="0%")
    mp3 = Column(LargeBinary, nullable=False)
    origin = Column(String(10), nullable=False, default="local") # "local" | "azure"
    created_at = Column(DateTime, default=utcnow)

class RenderJob(Base):
    __tablename__ = "render_jobs"

    cache_key = Column(String(32), primary_key=True, index=True)
    text = Column(Text, nullable=False)
    voice = Column(String(100), nullable=False)
    rate = Column(String(10), nullable=False, default="0%")
    pitch = Column(String(10), nullable=False, default="0%")
    status = Column(String(20), nullable=False, default="pending") # "pending" | "processing" | "done" | "failed"
    attempts = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

class Feedback(Base):
    __tablename__ = "feedbacks"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    feedback_type = Column(String(50), nullable=False, default="card_error") # "pronunciation" | "definition" | "system_error" | "general"
    card_id = Column(String(100), nullable=True)
    card_term = Column(String(255), nullable=True)
    set_title = Column(String(255), nullable=True)
    message = Column(Text, nullable=False)
    context_info = Column(Text, nullable=True, default="{}") # JSON metadata (UA, platform)
    status = Column(String(20), nullable=False, default="open") # "open" | "resolved"
    created_at = Column(DateTime, default=utcnow)

    user = relationship("User", back_populates="feedbacks")

class StudySchedule(Base):
    __tablename__ = "study_schedules"

    id = Column(Integer, primary_key=True, index=True)
    set_id = Column(String(100), nullable=False, index=True)
    set_title = Column(String(255), nullable=False)
    class_name = Column(String(50), nullable=False, default="all") # "all" | "Lớp A" | "Lớp B"
    scheduled_date = Column(String(10), nullable=False, index=True) # "YYYY-MM-DD"
    note = Column(Text, nullable=True, default="")
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=utcnow)

    creator = relationship("User", foreign_keys=[created_by])

class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    endpoint = Column(Text, nullable=False, unique=True, index=True)
    p256dh = Column(Text, nullable=False)
    auth = Column(Text, nullable=False)
    user_agent = Column(String(255), nullable=True, default="")
    created_at = Column(DateTime, default=utcnow)

    user = relationship("User", back_populates="push_subscriptions")

class UserActivityLog(Base):
    __tablename__ = "user_activity_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    activity_date = Column(String(10), nullable=False, index=True) # "YYYY-MM-DD"
    cards_studied = Column(Integer, default=0, nullable=False)
    reviews_count = Column(Integer, default=0, nullable=False)
    correct_count = Column(Integer, default=0, nullable=False)
    incorrect_count = Column(Integer, default=0, nullable=False)
    study_seconds = Column(Integer, default=0, nullable=False)
    tts_count = Column(Integer, default=0, nullable=False)
    ai_count = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="activity_logs")




class DeletedSet(Base):
    __tablename__ = "deleted_sets"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    set_id = Column(String(100), nullable=False, index=True)
    deleted_at = Column(DateTime, default=utcnow)


class DeletedFolder(Base):
    __tablename__ = "deleted_folders"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    folder_id = Column(String(100), nullable=False, index=True)
    name = Column(String(100), nullable=True)
    color = Column(String(30), nullable=True)
    set_ids = Column(Text, nullable=True, default="[]")
    deleted_at = Column(DateTime, default=utcnow)


class UsedApprovalToken(Base):
    __tablename__ = "used_approval_tokens"

    jti = Column(String(64), primary_key=True, index=True)
    user_id = Column(Integer, nullable=False)
    used_at = Column(DateTime, default=utcnow)


class RevokedToken(Base):
    __tablename__ = "revoked_tokens"

    jti = Column(String(64), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    revoked_at = Column(DateTime, default=utcnow)
    expires_at = Column(DateTime, nullable=False, index=True)



class ExtensionPairCode(Base):
    """Ma ghep doi extension (v1.2+): extension tao ma 8 ky tu (chu+so khong gay nham),
    user nhap ma tren web khi dang dang nhap (ke ca tai khoan Google khong co mat khau)
    de gan extension voi tai khoan. Chi luu SHA-256 cua ma va cua pair_secret. Ma song 60 giay,
    dung 1 lan. Thoi gian luu bang epoch giay (int) de tranh lech naive/aware
    giua SQLite va Postgres."""
    __tablename__ = "extension_pair_codes"

    id = Column(Integer, primary_key=True, index=True)
    code_hash = Column(String(64), unique=True, index=True, nullable=False)
    secret_hash = Column(String(64), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    ip = Column(String(64), nullable=True)
    created_at = Column(BigInteger, nullable=False)
    expires_at = Column(BigInteger, nullable=False, index=True)
    claimed_at = Column(BigInteger, nullable=True)
    consumed_at = Column(BigInteger, nullable=True)
