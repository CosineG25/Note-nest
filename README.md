# Note-Nest

A lightweight Flask + SQLite productivity workspace for tasks, study notes, code snippets, and reference images.

## Highlights

- Node-based directory view for easy navigation and quick note access.
- Task filters for All, Active, Today, Overdue, and Completed
- Search across tasks, text notes, code, and image filenames (`Ctrl/⌘ + K`)
- Task priority, due date, details, colours, and one-click completion
- Clear completed tasks or clear the complete workspace from Data tools
- Structured notes built from unlimited Text and Code blocks
- Three main workspace tabs: Tasks, Notes, and Guide
- One unified Notes area for Text notes, Code items, and Image files, with All, Pinned Notes, Text, Image, and Code filters
- Title-only file cards; open an item to reveal its full text, code, or image
- Explicit item type is preserved even when an item contains mixed Text and Code blocks
- Hierarchical folders, nested directories, pinning, sorting, and filtering
- Image uploads for PNG, JPG, GIF, and WEBP, adjustable title-card density, full-size preview, and delete
- Light and Dark themes, with the selected theme remembered in the browser
- JSON export and restore for folders, notes, code snippets, and tasks; image files are intentionally excluded
- **Guide**: a built-in, seven-step visual tour, including the unified Notes/Image filter screenshot and a “How It Works” guide tab
- Responsive layout for desktop, tablet, and mobile

## Default login

The app creates a local admin account automatically on first startup. No registration is needed.

- **Username:** `admin`
- **Password:** `admin123`

The login screen is required before accessing the workspace and its APIs. The `/register` route redirects to login.

## Preloaded demo workspace

A fresh database is seeded once with 13 folders, 25 distinct text notes, 36 code snippets, and 12 tasks. The seed includes GATE CSE topics, programming examples, web development references, and a small project-planning area. Existing non-empty workspaces are not overwritten.

## Run locally

```bash
python -m venv venv
# Windows: venv\Scripts\activate
# macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
python app.py
```

Open `http://127.0.0.1:5000` and sign in with the default credentials above.

## Data and uploads

- The SQLite database is created as `note_nest.db` in the project folder.
- Uploaded images are stored separately under Flask's `instance/uploads` directory and are served only to an authenticated user.
- JSON backups include folders, Notes, Code snippets, and tasks. They do not contain image metadata or image files. Restoring a JSON backup replaces those text/task sections but leaves saved images untouched.
- **Clear All** removes tasks, notes, code snippets, folders, saved image records, and uploaded image files.

## Existing database compatibility

The database migrates existing `notes` and `tasks` tables automatically when the app starts. Existing single-text and single-code notes remain readable and are converted into the block editor when opened. Existing flat note categories are automatically converted into root-level folders so older notes keep their grouping.

## Deployment note

Before exposing the application beyond localhost, set a unique, high-entropy `NOTE_NEST_SECRET_KEY` environment variable. Also replace the demo admin password with a private password before hosting it publicly.
