"""
Note-Nest — lightweight task + structured note manager.
Flask + SQLite + vanilla JavaScript.
"""

import json
import os
import uuid
from datetime import date, datetime, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, g, jsonify, redirect, render_template, request, send_from_directory, session, url_for
from werkzeug.security import check_password_hash
from werkzeug.utils import secure_filename

from db import get_db, init_db
from demo_data import ensure_default_data

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("NOTE_NEST_SECRET_KEY", "note-nest-dev-secret-change-me")
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024 * 1024
UPLOAD_DIR = Path(app.instance_path) / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
init_db()
_seed_conn = get_db()
ensure_default_data(_seed_conn)
_seed_conn.close()


VALID_COLORS = {"yellow", "pink", "blue", "green", "purple", "grey"}
VALID_PRIORITIES = {"low", "medium", "high"}


def json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ValueError("Invalid JSON request body.")
    return data


def int_clamped(value, default, minimum, maximum):
    try:
        number = int(value)
    except (TypeError, ValueError):
        number = default
    return max(minimum, min(number, maximum))


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if g.user_id is None:
            if request.path.startswith("/api/"):
                return jsonify({"error": "not authenticated"}), 401
            return redirect(url_for("login"))
        return view(*args, **kwargs)

    return wrapped


@app.before_request
def load_user():
    """Load a valid user into the request context and repair stale sessions.

    The browser can keep a signed Flask session cookie even when the local SQLite
    database was replaced, restored from a backup, or migrated. In that case the
    cookie may contain an old user id that no longer exists, which would make any
    INSERT into tasks/notes fail their foreign-key constraint. When the username
    in the session still exists, rebind the session to its current database id.
    Otherwise clear the stale session so protected APIs return a normal 401.
    """
    g.user_id = None
    g.username = None

    session_user_id = session.get("user_id")
    session_username = session.get("username")
    if session_user_id is None and not session_username:
        return

    db = get_db()
    try:
        user = None
        if session_user_id is not None:
            user = db.execute(
                "SELECT id, username FROM users WHERE id = ?",
                (session_user_id,),
            ).fetchone()

        # If the id is stale but the username is still valid, repair the session
        # instead of letting task/note inserts hit FOREIGN KEY constraint errors.
        if user is None and session_username:
            user = db.execute(
                "SELECT id, username FROM users WHERE username = ?",
                (str(session_username).strip(),),
            ).fetchone()

        if user is None:
            session.clear()
            return

        g.user_id = int(user["id"])
        g.username = user["username"]
        session["user_id"] = g.user_id
        session["username"] = g.username
    finally:
        db.close()


@app.route("/")
def index():
    return redirect(url_for("dashboard") if g.user_id else url_for("login"))


@app.route("/register", methods=["GET", "POST"])
def register_disabled():
    # This is a single-user demo workspace with a seeded admin account.
    return redirect(url_for("login"))


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return render_template("login.html", just_registered=request.args.get("registered"))

    username = request.form.get("username", "").strip()
    password = request.form.get("password", "")
    db = get_db()
    user = db.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    db.close()

    if not user or not check_password_hash(user["password_hash"], password):
        return render_template("login.html", error="Incorrect username or password.")

    session.clear()
    session.permanent = False
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    return redirect(url_for("dashboard"))


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.route("/dashboard")
@login_required
def dashboard():
    return render_template("dashboard.html", username=g.username)


# ---------------------------------------------------------------- Tasks --

@app.route("/api/tasks", methods=["GET"])
@login_required
def api_tasks_list():
    db = get_db()
    rows = db.execute(
        """SELECT * FROM tasks
           WHERE user_id = ?
           ORDER BY completed ASC,
                    CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                    due_date ASC,
                    id DESC""",
        (g.user_id,),
    ).fetchall()
    db.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/tasks", methods=["POST"])
@login_required
def api_tasks_create():
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"error": "Title is required."}), 400

    priority = data.get("priority", "medium")
    if priority not in VALID_PRIORITIES:
        priority = "medium"
    color = data.get("color", "yellow")
    if color not in VALID_COLORS:
        color = "yellow"
    due_date = data.get("due_date") or None
    details = (data.get("details") or "").strip()

    db = get_db()
    try:
        cur = db.execute(
            "INSERT INTO tasks (user_id, title, details, priority, due_date, color) VALUES (?, ?, ?, ?, ?, ?)",
            (g.user_id, title, details, priority, due_date, color),
        )
        db.commit()
        row = db.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (cur.lastrowid, g.user_id)).fetchone()
        if not row:
            raise RuntimeError("Task was inserted but could not be read back.")
        return jsonify(dict(row)), 201
    except Exception as exc:
        db.rollback()
        app.logger.exception("Task create failed")
        if "FOREIGN KEY constraint failed" in str(exc):
            session.clear()
            return jsonify({"error": "Your login session is out of date. Please log in again."}), 401
        return jsonify({"error": f"Could not save task: {exc}"}), 500
    finally:
        db.close()


@app.route("/api/tasks/<int:task_id>", methods=["PATCH"])
@login_required
def api_tasks_update(task_id):
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    db = get_db()
    task = db.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, g.user_id)).fetchone()
    if not task:
        db.close()
        return jsonify({"error": "not found"}), 404

    title = (data.get("title", task["title"]) or "").strip() or task["title"]
    details = (data.get("details", task["details"]) or "").strip()
    priority = data.get("priority", task["priority"])
    if priority not in VALID_PRIORITIES:
        priority = task["priority"]
    color = data.get("color", task["color"])
    if color not in VALID_COLORS:
        color = task["color"]
    due_date = data.get("due_date", task["due_date"]) or None
    completed = bool(data.get("completed", task["completed"]))

    try:
        db.execute(
            """UPDATE tasks
               SET title=?, details=?, priority=?, color=?, due_date=?, completed=?, updated_at=CURRENT_TIMESTAMP
               WHERE id=? AND user_id=?""",
            (title, details, priority, color, due_date, 1 if completed else 0, task_id, g.user_id),
        )
        db.commit()
        row = db.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, g.user_id)).fetchone()
        if not row:
            raise RuntimeError("Task update could not be confirmed.")
        return jsonify(dict(row))
    except Exception as exc:
        db.rollback()
        app.logger.exception("Task update failed")
        if "FOREIGN KEY constraint failed" in str(exc):
            session.clear()
            return jsonify({"error": "Your login session is out of date. Please log in again."}), 401
        return jsonify({"error": f"Could not save task: {exc}"}), 500
    finally:
        db.close()


@app.route("/api/tasks/<int:task_id>", methods=["DELETE"])
@login_required
def api_tasks_delete(task_id):
    db = get_db()
    db.execute("DELETE FROM tasks WHERE id = ? AND user_id = ?", (task_id, g.user_id))
    db.commit()
    db.close()
    return jsonify({"ok": True})


@app.route("/api/tasks/clear-completed", methods=["POST"])
@login_required
def api_tasks_clear_completed():
    db = get_db()
    cur = db.execute("DELETE FROM tasks WHERE user_id = ? AND completed = 1", (g.user_id,))
    db.commit()
    removed = cur.rowcount
    db.close()
    return jsonify({"ok": True, "removed": removed})


# ---------------------------------------------------------------- Notes + Folders --

def folder_response(row, note_count=0):
    data = dict(row)
    data["note_count"] = int(note_count or 0)
    return data


def get_user_folder(db, folder_id, user_id):
    if folder_id in (None, "", 0, "null"):
        return None
    try:
        folder_id = int(folder_id)
    except (TypeError, ValueError):
        raise ValueError("Invalid folder.")
    folder = db.execute(
        "SELECT * FROM folders WHERE id = ? AND user_id = ?",
        (folder_id, user_id),
    ).fetchone()
    if not folder:
        raise ValueError("Folder not found.")
    return folder


def resolve_legacy_category_folder(db, category, user_id):
    category = (category or "").strip()
    if not category:
        return ensure_unspecified_folder(db, user_id)
    folder = db.execute(
        """SELECT * FROM folders
           WHERE user_id = ? AND parent_id IS NULL AND name COLLATE NOCASE = ?
           LIMIT 1""",
        (user_id, category),
    ).fetchone()
    if folder:
        return folder["id"]
    cur = db.execute(
        "INSERT INTO folders (user_id, name, parent_id) VALUES (?, ?, NULL)",
        (user_id, category),
    )
    return cur.lastrowid


def ensure_unspecified_folder(db, user_id):
    folder = db.execute(
        """SELECT id FROM folders
           WHERE user_id = ? AND parent_id IS NULL
             AND name COLLATE NOCASE = 'Unspecified'
           LIMIT 1""",
        (user_id,),
    ).fetchone()
    if folder:
        return int(folder["id"])
    cur = db.execute(
        "INSERT INTO folders (user_id, name, parent_id) VALUES (?, 'Unspecified', NULL)",
        (user_id,),
    )
    return int(cur.lastrowid)


@app.route("/api/folders", methods=["GET"])
@login_required
def api_folders_list():
    db = get_db()
    rows = db.execute(
        """SELECT f.*, COUNT(n.id) AS note_count
           FROM folders f
           LEFT JOIN notes n ON n.folder_id = f.id AND n.user_id = f.user_id
           WHERE f.user_id = ?
           GROUP BY f.id
           ORDER BY COALESCE(f.parent_id, 0), f.name COLLATE NOCASE, f.id""",
        (g.user_id,),
    ).fetchall()
    db.close()
    return jsonify([folder_response(r, r["note_count"]) for r in rows])


@app.route("/api/folders", methods=["POST"])
@login_required
def api_folders_create():
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Folder name is required."}), 400
    if len(name) > 60:
        return jsonify({"error": "Folder name must be 60 characters or fewer."}), 400

    db = get_db()
    try:
        parent_id = data.get("parent_id")
        parent = get_user_folder(db, parent_id, g.user_id)
        parent_id = parent["id"] if parent else None
        duplicate = db.execute(
            """SELECT id FROM folders
               WHERE user_id = ? AND name COLLATE NOCASE = ?
                 AND ((parent_id = ?) OR (parent_id IS NULL AND ? IS NULL))
               LIMIT 1""",
            (g.user_id, name, parent_id, parent_id),
        ).fetchone()
        if duplicate:
            return jsonify({"error": "A folder with that name already exists here."}), 409

        cur = db.execute(
            "INSERT INTO folders (user_id, name, parent_id) VALUES (?, ?, ?)",
            (g.user_id, name, parent_id),
        )
        db.commit()
        row = db.execute(
            "SELECT f.*, 0 AS note_count FROM folders f WHERE f.id = ? AND f.user_id = ?",
            (cur.lastrowid, g.user_id),
        ).fetchone()
        return jsonify(folder_response(row)), 201
    except ValueError as exc:
        db.rollback()
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        db.rollback()
        app.logger.exception("Folder create failed")
        return jsonify({"error": f"Could not create folder: {exc}"}), 500
    finally:
        db.close()


@app.route("/api/folders/<int:folder_id>", methods=["PATCH"])
@login_required
def api_folders_update(folder_id):
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Folder name is required."}), 400
    if len(name) > 60:
        return jsonify({"error": "Folder name must be 60 characters or fewer."}), 400

    db = get_db()
    try:
        folder = get_user_folder(db, folder_id, g.user_id)
        if folder is None:
            return jsonify({"error": "Folder not found."}), 404
        duplicate = db.execute(
            """SELECT id FROM folders
               WHERE user_id = ? AND id != ? AND parent_id IS ?
                 AND name COLLATE NOCASE = ?
               LIMIT 1""",
            (g.user_id, folder_id, folder["parent_id"], name),
        ).fetchone()
        if duplicate:
            return jsonify({"error": "A folder with that name already exists here."}), 409
        db.execute(
            "UPDATE folders SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
            (name, folder_id, g.user_id),
        )
        db.commit()
        row = db.execute(
            """SELECT f.*, COUNT(n.id) AS note_count
               FROM folders f LEFT JOIN notes n ON n.folder_id=f.id AND n.user_id=f.user_id
               WHERE f.id=? AND f.user_id=?
               GROUP BY f.id""",
            (folder_id, g.user_id),
        ).fetchone()
        return jsonify(folder_response(row, row["note_count"]))
    except ValueError as exc:
        db.rollback()
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        db.rollback()
        app.logger.exception("Folder update failed")
        return jsonify({"error": f"Could not rename folder: {exc}"}), 500
    finally:
        db.close()


@app.route("/api/folders/<int:folder_id>", methods=["DELETE"])
@login_required
def api_folders_delete(folder_id):
    db = get_db()
    try:
        folder = get_user_folder(db, folder_id, g.user_id)
        if folder is None:
            return jsonify({"error": "Folder not found."}), 404
        child = db.execute("SELECT 1 FROM folders WHERE user_id=? AND parent_id=? LIMIT 1", (g.user_id, folder_id)).fetchone()
        note = db.execute("SELECT 1 FROM notes WHERE user_id=? AND folder_id=? LIMIT 1", (g.user_id, folder_id)).fetchone()
        if child or note:
            return jsonify({"error": "Only empty folders can be deleted."}), 409
        db.execute("DELETE FROM folders WHERE id=? AND user_id=?", (folder_id, g.user_id))
        db.commit()
        return jsonify({"ok": True})
    finally:
        db.close()


@app.route("/api/notes", methods=["GET"])
@login_required
def api_notes_list():
    db = get_db()
    rows = db.execute(
        """SELECT * FROM notes
           WHERE user_id = ?
           ORDER BY pinned DESC, updated_at DESC, id DESC""",
        (g.user_id,),
    ).fetchall()
    db.close()
    return jsonify([dict(r) for r in rows])


def extract_folder_id(data, db, user_id, existing_note=None):
    if "folder_id" in data:
        folder = get_user_folder(db, data.get("folder_id"), user_id)
        return folder["id"] if folder else ensure_unspecified_folder(db, user_id)
    category = data.get("category")
    if category is not None:
        return resolve_legacy_category_folder(db, category, user_id)
    if existing_note is not None:
        return existing_note["folder_id"] or ensure_unspecified_folder(db, user_id)
    return ensure_unspecified_folder(db, user_id)


@app.route("/api/notes", methods=["POST"])
@login_required
def api_notes_create():
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    title = (data.get("title") or "Untitled").strip() or "Untitled"
    content = data.get("content", "")
    if not isinstance(content, str):
        content = str(content or "")
    is_code = 1 if data.get("is_code") else 0
    language = data.get("language", "plaintext") or "plaintext"
    color = data.get("color", "blue")
    if color not in VALID_COLORS:
        color = "blue"
    width = int_clamped(data.get("width", 480), 480, 320, 1400)
    height = int_clamped(data.get("height", 220), 220, 140, 900)
    pinned = 1 if data.get("pinned") else 0

    db = get_db()
    try:
        folder_id = extract_folder_id(data, db, g.user_id)
        legacy_category = None if "folder_id" in data else ((data.get("category") or "").strip() or None)
        cur = db.execute(
            """INSERT INTO notes
               (user_id, title, content, is_code, language, color, width, height, category, folder_id, pinned)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (g.user_id, title, content, is_code, language, color, width, height, legacy_category, folder_id, pinned),
        )
        db.commit()
        row = db.execute("SELECT * FROM notes WHERE id = ? AND user_id = ?", (cur.lastrowid, g.user_id)).fetchone()
        if not row:
            raise RuntimeError("Note was inserted but could not be read back.")
        return jsonify(dict(row)), 201
    except ValueError as exc:
        db.rollback()
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        db.rollback()
        app.logger.exception("Note create failed")
        if "FOREIGN KEY constraint failed" in str(exc):
            session.clear()
            return jsonify({"error": "Your login session is out of date. Please log in again."}), 401
        return jsonify({"error": f"Could not save note: {exc}"}), 500
    finally:
        db.close()


@app.route("/api/notes/<int:note_id>", methods=["PATCH"])
@login_required
def api_notes_update(note_id):
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    db = get_db()
    note = db.execute("SELECT * FROM notes WHERE id = ? AND user_id = ?", (note_id, g.user_id)).fetchone()
    if not note:
        db.close()
        return jsonify({"error": "not found"}), 404

    title = (data.get("title", note["title"]) or "Untitled").strip() or "Untitled"
    content = data.get("content", note["content"])
    if not isinstance(content, str):
        content = str(content or "")
    is_code = 1 if data.get("is_code", note["is_code"]) else 0
    language = data.get("language", note["language"]) or "plaintext"
    color = data.get("color", note["color"])
    if color not in VALID_COLORS:
        color = note["color"]
    width = int_clamped(data.get("width", note["width"]), note["width"] or 480, 320, 1400)
    height = int_clamped(data.get("height", note["height"]), note["height"] or 220, 140, 900)
    pinned = 1 if data.get("pinned", note["pinned"]) else 0

    try:
        folder_id = extract_folder_id(data, db, g.user_id, existing_note=note)
        if "folder_id" in data:
            legacy_category = None
        else:
            legacy_category = data.get("category", note["category"])
            legacy_category = legacy_category.strip() if isinstance(legacy_category, str) else legacy_category
            legacy_category = legacy_category or None
        db.execute(
            """UPDATE notes
               SET title=?, content=?, is_code=?, language=?, color=?, width=?, height=?, category=?, folder_id=?, pinned=?, updated_at=CURRENT_TIMESTAMP
               WHERE id=? AND user_id=?""",
            (title, content, is_code, language, color, width, height, legacy_category, folder_id, pinned, note_id, g.user_id),
        )
        db.commit()
        row = db.execute("SELECT * FROM notes WHERE id = ? AND user_id = ?", (note_id, g.user_id)).fetchone()
        if not row:
            raise RuntimeError("Note update could not be confirmed.")
        return jsonify(dict(row))
    except ValueError as exc:
        db.rollback()
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        db.rollback()
        app.logger.exception("Note update failed")
        if "FOREIGN KEY constraint failed" in str(exc):
            session.clear()
            return jsonify({"error": "Your login session is out of date. Please log in again."}), 401
        return jsonify({"error": f"Could not save note: {exc}"}), 500
    finally:
        db.close()


@app.route("/api/notes/<int:note_id>/pin", methods=["POST"])
@login_required
def api_notes_pin(note_id):
    try:
        data = json_body()
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    pinned = 1 if data.get("pinned") else 0
    db = get_db()
    db.execute(
        "UPDATE notes SET pinned=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?",
        (pinned, note_id, g.user_id),
    )
    db.commit()
    row = db.execute("SELECT * FROM notes WHERE id=? AND user_id=?", (note_id, g.user_id)).fetchone()
    db.close()
    if not row:
        return jsonify({"error": "not found"}), 404
    return jsonify(dict(row))


@app.route("/api/notes/<int:note_id>", methods=["DELETE"])
@login_required
def api_notes_delete(note_id):
    db = get_db()
    db.execute("DELETE FROM notes WHERE id = ? AND user_id = ?", (note_id, g.user_id))
    db.commit()
    db.close()
    return jsonify({"ok": True})


@app.route("/api/categories")
@login_required
def api_categories():
    # Backward-compatible endpoint for older clients. New UI uses /api/folders.
    db = get_db()
    rows = db.execute(
        """SELECT name FROM folders
           WHERE user_id = ? AND parent_id IS NULL
           ORDER BY name COLLATE NOCASE""",
        (g.user_id,),
    ).fetchall()
    db.close()
    return jsonify([r["name"] for r in rows])


# ----------------------------------------------------------- Images --

MAX_IMAGE_BYTES = 12 * 1024 * 1024
IMAGE_SIGNATURES = {
    "image/jpeg": (b"\xff\xd8\xff", ".jpg"),
    "image/png": (b"\x89PNG\r\n\x1a\n", ".png"),
    "image/gif": (b"GIF87a", ".gif"),
}


def detect_image_type(header):
    for mime, (signature, extension) in IMAGE_SIGNATURES.items():
        if header.startswith(signature):
            return mime, extension
    if header.startswith(b"GIF89a"):
        return "image/gif", ".gif"
    if header.startswith(b"RIFF") and header[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None, None


def image_json(row):
    return {
        "id": row["id"],
        "original_name": row["original_name"],
        "mime_type": row["mime_type"],
        "size_bytes": row["size_bytes"],
        "created_at": row["created_at"],
        "url": url_for("image_file", filename=row["filename"]),
    }


@app.route("/api/images", methods=["GET"])
@login_required
def api_images_list():
    db = get_db()
    rows = db.execute(
        "SELECT * FROM images WHERE user_id=? ORDER BY created_at DESC, id DESC",
        (g.user_id,),
    ).fetchall()
    db.close()
    return jsonify([image_json(row) for row in rows])


@app.route("/api/images", methods=["POST"])
@login_required
def api_images_upload():
    uploads = request.files.getlist("files") or ([request.files["file"]] if "file" in request.files else [])
    if not uploads:
        return jsonify({"error": "Choose at least one image to upload."}), 400
    if len(uploads) > 20:
        return jsonify({"error": "Upload up to 20 images at a time."}), 400

    saved = []
    created_files = []
    db = get_db()
    try:
        for uploaded in uploads:
            if not uploaded or not uploaded.filename:
                continue
            original_name = secure_filename(uploaded.filename)[:180] or "image"
            header = uploaded.stream.read(16)
            uploaded.stream.seek(0)
            mime, extension = detect_image_type(header)
            if not mime:
                raise ValueError(f"{original_name} is not a supported image (PNG, JPG, GIF, or WEBP).")
            data = uploaded.stream.read(MAX_IMAGE_BYTES + 1)
            if len(data) > MAX_IMAGE_BYTES:
                raise ValueError(f"{original_name} exceeds the 12 MB per-image limit.")
            filename = f"{uuid.uuid4().hex}{extension}"
            target = UPLOAD_DIR / filename
            target.write_bytes(data)
            created_files.append(target)
            cur = db.execute(
                "INSERT INTO images (user_id, original_name, filename, mime_type, size_bytes) VALUES (?,?,?,?,?)",
                (g.user_id, original_name, filename, mime, len(data)),
            )
            row = db.execute("SELECT * FROM images WHERE id=?", (cur.lastrowid,)).fetchone()
            saved.append(image_json(row))
        db.commit()
        return jsonify(saved), 201
    except ValueError as exc:
        db.rollback()
        # Remove only files created by this request when validation fails midway.
        for path in created_files:
            try: path.unlink(missing_ok=True)
            except OSError: pass
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        db.rollback()
        for path in created_files:
            try: path.unlink(missing_ok=True)
            except OSError: pass
        app.logger.exception("Image upload failed")
        return jsonify({"error": "Could not store the selected image(s)."}), 500
    finally:
        db.close()


@app.route("/api/images/<int:image_id>", methods=["DELETE"])
@login_required
def api_images_delete(image_id):
    db = get_db()
    row = db.execute("SELECT filename FROM images WHERE id=? AND user_id=?", (image_id, g.user_id)).fetchone()
    if not row:
        db.close()
        return jsonify({"error": "Image not found."}), 404
    db.execute("DELETE FROM images WHERE id=? AND user_id=?", (image_id, g.user_id))
    db.commit()
    db.close()
    try: (UPLOAD_DIR / row["filename"]).unlink(missing_ok=True)
    except OSError: app.logger.warning("Could not remove image file %s", row["filename"])
    return jsonify({"ok": True})


@app.route("/image-files/<filename>")
@login_required
def image_file(filename):
    db = get_db()
    row = db.execute(
        "SELECT mime_type FROM images WHERE filename=? AND user_id=?",
        (filename, g.user_id),
    ).fetchone()
    db.close()
    if not row:
        return jsonify({"error": "Image not found."}), 404
    return send_from_directory(UPLOAD_DIR, filename, mimetype=row["mime_type"], as_attachment=False, max_age=0)


# ----------------------------------------------------------- Backup / Restore --

@app.route("/api/backup", methods=["GET"])
@login_required
def api_backup_export():
    db = get_db()
    folders_rows = db.execute("SELECT id,name,parent_id FROM folders WHERE user_id=? ORDER BY id", (g.user_id,)).fetchall()
    note_rows = db.execute("SELECT * FROM notes WHERE user_id=? ORDER BY id", (g.user_id,)).fetchall()
    task_rows = db.execute("SELECT * FROM tasks WHERE user_id=? ORDER BY id", (g.user_id,)).fetchall()
    db.close()
    note_data = [dict(row) for row in note_rows]
    return jsonify({
        "format": "note-nest-backup",
        "version": 1,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "folders": [dict(row) for row in folders_rows],
        "notes": [row for row in note_data if not row["is_code"]],
        "codes": [row for row in note_data if row["is_code"]],
        "tasks": [dict(row) for row in task_rows],
    })


@app.route("/api/restore", methods=["POST"])
@login_required
def api_backup_restore():
    try:
        data = json_body()
        if data.get("format") not in ("note-nest-backup", "note-nest"):
            raise ValueError("This file is not a supported Note-Nest JSON backup.")
        if int(data.get("version", 0)) != 1:
            raise ValueError("Unsupported backup version.")
        folders_in = data.get("folders", [])
        notes_in = data.get("notes", [])
        codes_in = data.get("codes", [])
        tasks_in = data.get("tasks", [])
        if not all(isinstance(part, list) for part in (folders_in, notes_in, codes_in, tasks_in)):
            raise ValueError("Backup sections must be JSON arrays.")
        if len(folders_in) > 500 or len(notes_in) + len(codes_in) > 3000 or len(tasks_in) > 3000:
            raise ValueError("The backup contains more items than this workspace can restore.")
    except (ValueError, TypeError) as exc:
        return jsonify({"error": str(exc)}), 400

    db = get_db()
    folder_map = {}
    try:
        db.execute("DELETE FROM tasks WHERE user_id=?", (g.user_id,))
        db.execute("DELETE FROM notes WHERE user_id=?", (g.user_id,))
        db.execute("DELETE FROM folders WHERE user_id=?", (g.user_id,))

        pending = list(folders_in)
        while pending:
            before = len(pending)
            remaining = []
            for folder in pending:
                if not isinstance(folder, dict) or not (folder.get("name") or "").strip():
                    raise ValueError("A folder is missing its name.")
                old_id = str(folder.get("id", folder.get("key", "")))
                parent_old = folder.get("parent_id")
                if parent_old is not None and str(parent_old) not in folder_map:
                    remaining.append(folder)
                    continue
                parent_id = folder_map.get(str(parent_old)) if parent_old is not None else None
                cur = db.execute(
                    "INSERT INTO folders (user_id,name,parent_id) VALUES (?,?,?)",
                    (g.user_id, str(folder["name"]).strip()[:60], parent_id),
                )
                if old_id:
                    folder_map[old_id] = int(cur.lastrowid)
            if len(remaining) == before:
                raise ValueError("The folder hierarchy contains an invalid parent or cycle.")
            pending = remaining

        def restore_note(note, is_code):
            if not isinstance(note, dict):
                raise ValueError("A note entry is not an object.")
            title = str(note.get("title") or "Untitled").strip()[:120] or "Untitled"
            content = note.get("content", "")
            if not isinstance(content, str):
                content = json.dumps(content, ensure_ascii=False)
            if len(content) > 2_000_000:
                raise ValueError(f"Note '{title}' is too large to restore.")
            folder_old = note.get("folder_id")
            folder_id = folder_map.get(str(folder_old)) if folder_old is not None else None
            color = note.get("color", "blue")
            if color not in VALID_COLORS: color = "blue"
            language = str(note.get("language") or "plaintext")[:40]
            db.execute(
                """INSERT INTO notes (user_id,title,content,is_code,language,color,width,height,category,folder_id,pinned)
                   VALUES (?,?,?,?,?,?,?,?,NULL,?,?)""",
                (g.user_id, title, content, 1 if is_code else 0, language, color,
                 int_clamped(note.get("width", 480), 480, 320, 1400),
                 int_clamped(note.get("height", 220), 220, 140, 900), folder_id,
                 1 if note.get("pinned") else 0),
            )

        for note in notes_in: restore_note(note, False)
        for note in codes_in: restore_note(note, True)
        # Backward compatibility with older backups that stored all notes together.
        if not notes_in and not codes_in and isinstance(data.get("all_notes"), list):
            for note in data["all_notes"]:
                if not isinstance(note, dict):
                    raise ValueError("A note entry is not an object.")
                restore_note(note, bool(note.get("is_code")))

        for task in tasks_in:
            if not isinstance(task, dict): raise ValueError("A task entry is not an object.")
            title = str(task.get("title") or "").strip()[:120]
            if not title: raise ValueError("A task is missing its title.")
            priority = task.get("priority", "medium")
            if priority not in VALID_PRIORITIES: priority = "medium"
            color = task.get("color", "yellow")
            if color not in VALID_COLORS: color = "yellow"
            db.execute(
                "INSERT INTO tasks (user_id,title,details,priority,due_date,color,completed) VALUES (?,?,?,?,?,?,?)",
                (g.user_id, title, str(task.get("details") or "")[:5000], priority,
                 task.get("due_date") or None, color, 1 if task.get("completed") else 0),
            )
        db.commit()
        return jsonify({"ok": True, "folders": len(folders_in), "notes": len(notes_in), "codes": len(codes_in), "tasks": len(tasks_in), "images": "unchanged"})
    except ValueError as exc:
        db.rollback()
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        db.rollback()
        app.logger.exception("JSON restore failed")
        return jsonify({"error": "Could not restore this backup."}), 500
    finally:
        db.close()


@app.route("/api/clear-all", methods=["POST"])
@login_required
def api_clear_all():
    db = get_db()
    rows = db.execute("SELECT filename FROM images WHERE user_id=?", (g.user_id,)).fetchall()
    try:
        db.execute("DELETE FROM tasks WHERE user_id=?", (g.user_id,))
        db.execute("DELETE FROM notes WHERE user_id=?", (g.user_id,))
        db.execute("DELETE FROM folders WHERE user_id=?", (g.user_id,))
        db.execute("DELETE FROM images WHERE user_id=?", (g.user_id,))
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
    for row in rows:
        try: (UPLOAD_DIR / row["filename"]).unlink(missing_ok=True)
        except OSError: app.logger.warning("Could not remove image file %s", row["filename"])
    return jsonify({"ok": True})


@app.errorhandler(413)
def request_too_large(_error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "The upload is too large. Images must be 12 MB or less each."}), 413
    return "Request too large", 413


# ----------------------------------------------------------- Dashboard --

@app.route("/api/summary")
@login_required
def api_summary():
    db = get_db()
    tasks = db.execute("SELECT * FROM tasks WHERE user_id = ?", (g.user_id,)).fetchall()
    notes = db.execute("SELECT * FROM notes WHERE user_id = ?", (g.user_id,)).fetchall()
    db.close()

    total = len(tasks)
    completed = sum(1 for t in tasks if t["completed"])
    today = date.today().isoformat()
    overdue = sum(1 for t in tasks if not t["completed"] and t["due_date"] and t["due_date"] < today)
    due_today = sum(1 for t in tasks if not t["completed"] and t["due_date"] == today)
    pinned_notes = sum(1 for n in notes if n["pinned"])
    score = round((completed / total) * 100) if total else 0

    return jsonify({
        "total": total,
        "completed": completed,
        "overdue": overdue,
        "due_today": due_today,
        "notes": len(notes),
        "pinned_notes": pinned_notes,
        "score": score,
    })


if __name__ == "__main__":
    app.run(debug=True)
