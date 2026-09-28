from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship
from database import Base

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(100), nullable=False, default="")
    role = Column(String(20), nullable=False, default="user") # "admin" | "user"
    is_approved = Column(Boolean, nullable=False, default=False)
    class_name = Column(String(50), nullable=True, default="Lớp A")
    reminder_time = Column(String(10), nullable=True, default="20:00") # "HH:MM", default 20:00
    created_at = Column(DateTime, default=datetime.utcnow)

    sets = relationship("StudySet", back_populates="owner", cascade="all, delete-orphan")
    folders = relationship("Folder", back_populates="owner", cascade="all, delete-orphan")

class StudySet(Base):
    __tablename__ = "study_sets"

    id = Column(String(100), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True, nullable=False, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True, default="")
    cards = Column(Text, nullable=False, default="[]") # JSON string of cards
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    owner = relationship("User", back_populates="sets")

class Folder(Base):
    __tablename__ = "folders"

    id = Column(String(100), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True, nullable=False, index=True)
    name = Column(String(100), nullable=False)
    color = Column(String(30), nullable=True, default="#4255ff")
    set_ids = Column(Text, nullable=False, default="[]") # JSON string of set ids
    created_at = Column(DateTime, default=datetime.utcnow)

    owner = relationship("User", back_populates="folders")

class QuizletCache(Base):
    __tablename__ = "quizlet_cache"

    quizlet_id = Column(String(50), primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    terms = Column(Text, nullable=False) # JSON string of terms
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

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
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", backref="feedbacks")

class StudySchedule(Base):
    __tablename__ = "study_schedules"

    id = Column(Integer, primary_key=True, index=True)
    set_id = Column(String(100), nullable=False, index=True)
    set_title = Column(String(255), nullable=False)
    class_name = Column(String(50), nullable=False, default="all") # "all" | "Lớp A" | "Lớp B"
    scheduled_date = Column(String(10), nullable=False, index=True) # "YYYY-MM-DD"
    note = Column(Text, nullable=True, default="")
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    creator = relationship("User", foreign_keys=[created_by])

class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    endpoint = Column(Text, nullable=False, unique=True, index=True)
    p256dh = Column(Text, nullable=False)
    auth = Column(Text, nullable=False)
    user_agent = Column(String(255), nullable=True, default="")
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", backref="push_subscriptions")


