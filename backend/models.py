from datetime import UTC, datetime

from database import Base
from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import relationship


def utcnow():
    return datetime.now(UTC)


CURRENT_PRIVACY_VERSION = "v2.0"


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
    privacy_version = Column(String(20), nullable=True, default=None)
    role = Column(String(20), nullable=False, default="user") # "admin" | "user"
    is_approved = Column(Boolean, nullable=False, default=False)
    token_version = Column(Integer, default=0, nullable=False)
    must_change_password = Column(Boolean, nullable=False, default=False)
    class_name = Column(String(50), nullable=True, default="Lớp A")
    reminder_time = Column(String(10), nullable=True, default="20:00") # "HH:MM", default 20:00 (primary/first slot)
    reminder_times = Column(String(32), nullable=True, default=None) # "HH:MM,HH:MM,HH:MM" (up to 3 slots/day)
    last_reminder_sent_date = Column(String(10), nullable=True) # "YYYY-MM-DD"
    last_reminder_sent_slots = Column(String(64), nullable=True) # "YYYY-MM-DD|HH:MM,HH:MM"
    created_at = Column(DateTime, default=utcnow, index=True)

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
    learning_goal = Column(String(32), nullable=True)
    current_level = Column(String(32), nullable=True)
    target_level = Column(String(32), nullable=True)
    onboarding_guide_version = Column(Integer, nullable=False, default=0)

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
    __table_args__ = (
        Index("ix_render_jobs_status_created", "status", "created_at"),
    )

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
    __table_args__ = (
        Index("ix_feedbacks_status_created", "status", "created_at"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    feedback_type = Column(String(50), nullable=False, default="card_error") # "pronunciation" | "definition" | "system_error" | "general"
    card_id = Column(String(100), nullable=True)
    card_term = Column(String(255), nullable=True)
    set_title = Column(String(255), nullable=True)
    message = Column(Text, nullable=False)
    context_info = Column(Text, nullable=True, default="{}") # JSON metadata (UA, platform)
    status = Column(String(20), nullable=False, default="open") # "open" | "resolved"
    is_public = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=utcnow)

    user = relationship("User", back_populates="feedbacks")

class StudySchedule(Base):
    __tablename__ = "study_schedules"
    __table_args__ = (
        Index("ix_study_schedules_date_class", "scheduled_date", "class_name"),
    )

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
    __table_args__ = (
        UniqueConstraint("user_id", "activity_date", name="uq_user_activity_user_date"),
    )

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
    __table_args__ = (
        Index("ix_deleted_sets_user_set", "user_id", "set_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    set_id = Column(String(100), nullable=False, index=True)
    deleted_at = Column(DateTime, default=utcnow)


class DeletedFolder(Base):
    __tablename__ = "deleted_folders"
    __table_args__ = (
        Index("ix_deleted_folders_user_folder", "user_id", "folder_id"),
    )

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


class WordBankLemma(Base):
    """Master word bank: single source of truth per canonical (word, pos)."""
    __tablename__ = "word_bank"
    __table_args__ = (
        UniqueConstraint("word", "pos", name="uq_word_bank_word_pos"),
        Index("ix_word_bank_status_freq", "status", "frequency_rank"),
    )

    lemma_id = Column(String(120), primary_key=True, index=True)
    word = Column(String(100), nullable=False, index=True)
    pos = Column(String(20), nullable=False, default="n")
    ipa = Column(String(120), nullable=False, default="")
    ipa_us = Column(String(120), nullable=True, default="")
    cefr = Column(String(10), nullable=True, default="")
    frequency_rank = Column(Integer, nullable=True, index=True)
    meaning_en = Column(Text, nullable=False, default="")
    meaning_vi = Column(Text, nullable=False, default="")
    short_meaning_vi = Column(String(80), nullable=True)
    short_meaning_status = Column(String(20), nullable=False, default="missing")
    short_meaning_version = Column(Integer, nullable=False, default=1)
    example_en = Column(Text, nullable=False, default="")
    example_vi = Column(Text, nullable=False, default="")
    collocations = Column(Text, nullable=False, default="[]")
    word_family = Column(Text, nullable=False, default="[]")
    topic_tags = Column(Text, nullable=False, default="[]")
    list_tags = Column(Text, nullable=False, default="[]")
    source_attribution = Column(Text, nullable=False, default="{}")
    source_kind = Column(String(24), nullable=False, default="base", index=True)
    field_sources = Column(Text, nullable=False, default="{}")
    confidence = Column(Float, nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    reviewed_by = Column(String(64), nullable=True)
    dataset_version = Column(String(32), nullable=True, index=True)
    enriched_at = Column(DateTime, nullable=True)
    synonyms = Column(Text, nullable=False, default="[]")
    antonyms = Column(Text, nullable=False, default="[]")
    confusables = Column(Text, nullable=False, default="[]")
    register = Column(String(64), nullable=True, default="")
    content_version = Column(Integer, nullable=False, default=1)
    status = Column(String(20), nullable=False, default="published", index=True)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


Index("ix_word_bank_lower_word", func.lower(WordBankLemma.word))


class DictMiss(Base):
    """Logs dictionary lookup misses to prioritize offline batch enrichment & curation."""
    __tablename__ = "dict_misses"

    term_norm = Column(String(120), primary_key=True)
    raw_term = Column(String(120), nullable=False)
    hit_count = Column(Integer, nullable=False, default=1)
    last_seen_at = Column(DateTime, default=utcnow, nullable=False, index=True)
    resolved_lemma_id = Column(String(120), nullable=True)


class DictRichCache(Base):
    """Permanent DB cache for AI-enriched multi-POS, per-sense bilingual dictionary entries."""
    __tablename__ = "dict_rich_cache"

    word_norm = Column(String(120), primary_key=True)
    schema_version = Column(Integer, nullable=False, default=1)
    payload_json = Column(Text, nullable=False)
    model_used = Column(String(80), nullable=True, default="")
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class LibrarySet(Base):
    """Curated built-in catalog set pointing to WordBankLemma via LibrarySetItem."""
    __tablename__ = "library_sets"

    id = Column(String(100), primary_key=True, index=True)
    slug = Column(String(120), unique=True, nullable=False, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=False, default="")
    track = Column(String(40), nullable=False, index=True)
    unit_group = Column(String(100), nullable=True, default="")
    topic_tag = Column(String(80), nullable=True, default="", index=True)
    lesson_no = Column(Integer, nullable=True)
    cefr_band = Column(String(20), nullable=True, default="")
    lemma_count = Column(Integer, nullable=False, default=0)
    order_index = Column(Integer, nullable=False, default=0, index=True)
    version = Column(Integer, nullable=False, default=1)
    is_published = Column(Boolean, nullable=False, default=True, index=True)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class LibrarySetItem(Base):
    """Normalized join table linking LibrarySet to ordered WordBankLemma entries."""
    __tablename__ = "library_set_items"
    __table_args__ = (
        UniqueConstraint("set_id", "position", name="uq_lib_set_pos"),
        UniqueConstraint("set_id", "lemma_id", name="uq_lib_set_lemma"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    set_id = Column(String(100), ForeignKey("library_sets.id", ondelete="CASCADE"), nullable=False, index=True)
    lemma_id = Column(String(120), ForeignKey("word_bank.lemma_id", ondelete="CASCADE"), nullable=False, index=True)
    position = Column(Integer, nullable=False, default=0)


class UserLibraryEnrollment(Base):
    """Reference link when a user adds/studies a built-in LibrarySet (zero card duplication)."""
    __tablename__ = "user_library_enrollment"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    set_id = Column(String(100), ForeignKey("library_sets.id", ondelete="CASCADE"), primary_key=True)
    folder_id = Column(String(100), nullable=True)
    last_position = Column(Integer, nullable=False, default=0)
    enrolled_at = Column(DateTime, default=utcnow, nullable=False)
    last_studied_at = Column(DateTime, default=utcnow, nullable=False)


class UserLemmaProgress(Base):
    """Cross-set IPU 6-stage SRS progress locked strictly to (user_id, lemma_id)."""
    __tablename__ = "user_lemma_progress"
    __table_args__ = (
        Index("ix_ulp_user_due", "user_id", "due_date"),
    )

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    lemma_id = Column(String(120), ForeignKey("word_bank.lemma_id", ondelete="CASCADE"), primary_key=True)
    stage = Column(Integer, nullable=False, default=0)
    state = Column(String(20), nullable=False, default="new")
    due_date = Column(String(10), nullable=True, index=True)
    first_studied_date = Column(String(10), nullable=True)
    last_advanced_date = Column(String(10), nullable=True)
    last_reviewed_date = Column(String(10), nullable=True)
    lapse_count = Column(Integer, default=0, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class UserLemmaStar(Base):
    """Cross-set starred lemma marker independent of SRS state."""
    __tablename__ = "user_lemma_stars"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    lemma_id = Column(String(120), ForeignKey("word_bank.lemma_id", ondelete="CASCADE"), primary_key=True)
    starred_at = Column(DateTime, default=utcnow, nullable=False)


class LibraryRevertOp(Base):
    """Persistent idempotency ledger for undo/revert operations."""
    __tablename__ = "library_revert_ops"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    client_op_id = Column(String(64), primary_key=True)
    lemma_id = Column(String(120), nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)


class LibraryProgressOp(Base):
    """Persistent idempotency ledger for offline/multi-device lemma review ops (30-day TTL)."""
    __tablename__ = "library_progress_ops"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    client_op_id = Column(String(64), primary_key=True)
    lemma_id = Column(String(120), nullable=False)
    studied_date = Column(String(10), nullable=False)
    is_known = Column(Boolean, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)
