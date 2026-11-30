import os

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from branches import MERGED_BRANCH_CODES

# Falls back to a local SQLite file for development. In production, set DATABASE_URL
# to a Postgres connection string so data survives redeploys — see docs/deployment.md.
SQLALCHEMY_DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./bankapp.db")

# Some hosts (Render, Heroku) hand out "postgres://" URLs, but SQLAlchemy's modern
# Postgres dialect requires the "postgresql://" scheme — normalize it here so
# whichever style the host gives us just works.
if SQLALCHEMY_DATABASE_URL.startswith("postgres://"):
    SQLALCHEMY_DATABASE_URL = SQLALCHEMY_DATABASE_URL.replace("postgres://", "postgresql://", 1)

# check_same_thread is a SQLite-only concept (FastAPI's threaded dev server would
# otherwise trip its single-thread default); Postgres doesn't need or accept it.
connect_args = {"check_same_thread": False} if SQLALCHEMY_DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(SQLALCHEMY_DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def run_migrations() -> None:
    """Add newly-introduced columns to an existing SQLite file without dropping data.

    SQLAlchemy's create_all() only creates missing tables, not missing columns on
    existing tables, so schema additions need a tiny manual ALTER TABLE step here.
    """
    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return
    existing_columns = {col["name"] for col in inspector.get_columns("users")}
    if "age" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN age INTEGER"))
    if "google_sub" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN google_sub VARCHAR(50)"))
    if "firebase_uid" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN firebase_uid VARCHAR(64)"))
    if "email_verified" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN email_verified BOOLEAN DEFAULT FALSE"))
    if "otp_hash" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN otp_hash VARCHAR(64)"))
    if "otp_expires_at" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN otp_expires_at TIMESTAMP"))
    if "otp_attempts" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN otp_attempts INTEGER DEFAULT 0"))
    if "pending_full_name" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN pending_full_name VARCHAR(120)"))
    if "pending_age" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN pending_age INTEGER"))
    if "pending_mobile" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN pending_mobile VARCHAR(15)"))
    if "branch_code" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN branch_code INTEGER"))
    if "pending_branch_code" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN pending_branch_code INTEGER"))
    for column, ddl in (
        ("first_name", "ALTER TABLE users ADD COLUMN first_name VARCHAR(60)"),
        ("last_name", "ALTER TABLE users ADD COLUMN last_name VARCHAR(60)"),
        ("pending_email", "ALTER TABLE users ADD COLUMN pending_email VARCHAR(120)"),
    ):
        if column not in existing_columns:
            with engine.begin() as conn:
                conn.execute(text(ddl))
    # Branch 216 was the Head Office counted twice: move anything still on it to 201.
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    branch_columns = [
        (table, column)
        for table, column in (
            ("users", "branch_code"),
            ("users", "previous_branch_code"),
            ("callback_requests", "branch_code"),
            ("customer_contacts", "branch_code"),
        )
        if table in tables and column in {c["name"] for c in inspector.get_columns(table)}
    ]
    with engine.begin() as conn:
        for old, new in MERGED_BRANCH_CODES.items():
            for table, column in branch_columns:
                conn.execute(text(f"UPDATE {table} SET {column} = :new WHERE {column} = :old"), {"new": new, "old": old})
        # A customer who "moved" between the two halves of the same branch didn't really move.
        if ("users", "previous_branch_code") in branch_columns:
            conn.execute(
                text("UPDATE users SET previous_branch_code = NULL, branch_changed_at = NULL WHERE previous_branch_code = branch_code")
            )
    # Older accounts only have full_name: split it once so they can be greeted by first name.
    with engine.begin() as conn:
        rows = conn.execute(text("SELECT id, full_name FROM users WHERE first_name IS NULL AND full_name IS NOT NULL")).fetchall()
        for user_id, full_name in rows:
            parts = full_name.split(maxsplit=1)
            if parts:
                conn.execute(
                    text("UPDATE users SET first_name = :f, last_name = :l WHERE id = :i"),
                    {"f": parts[0][:60], "l": (parts[1] if len(parts) > 1 else "")[:60] or None, "i": user_id},
                )
    if "previous_branch_code" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN previous_branch_code INTEGER"))
    if "branch_changed_at" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN branch_changed_at TIMESTAMP"))
    if "mobile_verified" not in existing_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN mobile_verified BOOLEAN DEFAULT FALSE"))
            conn.execute(text("UPDATE users SET mobile_verified = FALSE"))
    # One account per verified mobile number. Partial unique index (SQLite and Postgres
    # both support it): unverified numbers typed at signup may still repeat in old data.
    with engine.begin() as conn:
        conn.execute(
            text("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_verified_mobile ON users (mobile) WHERE mobile_verified")
        )
