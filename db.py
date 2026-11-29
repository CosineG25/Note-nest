"""SQLite helper for Note-Nest."""

import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).parent / "note_nest.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'medium',
    due_date TEXT,
    color TEXT NOT NULL DEFAULT 'yellow',
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES folders (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    original_name TEXT NOT NULL,
    filename TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    is_code INTEGER NOT NULL DEFAULT 0,
    language TEXT DEFAULT 'plaintext',
    color TEXT NOT NULL DEFAULT 'blue',
    width INTEGER DEFAULT 480,
    height INTEGER DEFAULT 220,
    category TEXT,
    folder_id INTEGER,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (folder_id) REFERENCES folders (id) ON DELETE SET NULL
);
"""


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def _ensure_column(conn, table, column, definition):
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def init_db():
    conn = get_db()
    conn.executescript(SCHEMA)
    _ensure_column(conn, "tasks", "details", "TEXT NOT NULL DEFAULT ''")
    _ensure_column(conn, "tasks", "updated_at", "TEXT DEFAULT NULL")
    _ensure_column(conn, "notes", "category", "TEXT")
    _ensure_column(conn, "notes", "folder_id", "INTEGER")
    _ensure_column(conn, "notes", "pinned", "INTEGER NOT NULL DEFAULT 0")
    _ensure_column(conn, "notes", "updated_at", "TEXT DEFAULT NULL")
    task_cols = {row["name"] for row in conn.execute("PRAGMA table_info(tasks)").fetchall()}
    note_cols = {row["name"] for row in conn.execute("PRAGMA table_info(notes)").fetchall()}
    if "created_at" in task_cols:
        conn.execute("UPDATE tasks SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)")
    else:
        conn.execute("UPDATE tasks SET updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)")
    if "created_at" in note_cols:
        conn.execute("UPDATE notes SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)")
    else:
        conn.execute("UPDATE notes SET updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)")

    # Migrate the old flat category field into root-level folders. This keeps
    # existing notes readable while giving the new UI a true hierarchy.
    legacy_categories = conn.execute(
        """SELECT DISTINCT user_id, TRIM(category) AS category
           FROM notes
           WHERE category IS NOT NULL AND TRIM(category) != '' AND folder_id IS NULL"""
    ).fetchall()
    for legacy in legacy_categories:
        user_id = int(legacy["user_id"])
        category = legacy["category"]
        folder = conn.execute(
            """SELECT id FROM folders
               WHERE user_id = ? AND parent_id IS NULL AND name COLLATE NOCASE = ?
               LIMIT 1""",
            (user_id, category),
        ).fetchone()
        if folder is None:
            cur = conn.execute(
                "INSERT INTO folders (user_id, name, parent_id) VALUES (?, ?, NULL)",
                (user_id, category),
            )
            folder_id = cur.lastrowid
        else:
            folder_id = folder["id"]
        conn.execute(
            "UPDATE notes SET folder_id = ? WHERE user_id = ? AND TRIM(category) = ? AND folder_id IS NULL",
            (folder_id, user_id, category),
        )

    # Notes that never had a category/folder belong in a real root-level
    # "Unspecified" folder so the root view can remain folder-only.
    unspecified_users = conn.execute(
        """SELECT DISTINCT user_id
           FROM notes
           WHERE folder_id IS NULL"""
    ).fetchall()
    for item in unspecified_users:
        user_id = int(item["user_id"])
        folder = conn.execute(
            """SELECT id FROM folders
               WHERE user_id = ? AND parent_id IS NULL
                 AND name COLLATE NOCASE = 'Unspecified'
               LIMIT 1""",
            (user_id,),
        ).fetchone()
        if folder is None:
            cur = conn.execute(
                "INSERT INTO folders (user_id, name, parent_id) VALUES (?, 'Unspecified', NULL)",
                (user_id,),
            )
            folder_id = cur.lastrowid
        else:
            folder_id = folder["id"]
        conn.execute(
            "UPDATE notes SET folder_id = ? WHERE user_id = ? AND folder_id IS NULL",
            (folder_id, user_id),
        )

    conn.execute("CREATE INDEX IF NOT EXISTS idx_folders_user_parent ON folders(user_id, parent_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_notes_user_folder ON notes(user_id, folder_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_images_user ON images(user_id, created_at)")
    conn.commit()
    conn.close()
