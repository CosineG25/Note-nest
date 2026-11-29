# Note-Nest — Product Requirements Document (Revised)

## Title
Note-Nest — a lightweight task & code-note manager

## Abstract
Note-Nest is a simple productivity web app for students. It combines a
ColorNote-style color-coded task/note board with a standout feature: a
resizable, VS Code–style code block for pasting and viewing code snippets
without losing indentation or formatting.

## Problem Statement
Students juggle to-do lists, class notes, and code snippets across
different apps. Regular note apps mangle code indentation and offer no
syntax highlighting. Note-Nest gives students one simple, color-coded
board for tasks and notes, with a proper code-viewing block built in.

## Objectives
1. Centralize daily tasks and notes in one simple, colorful board
   (inspired by ColorNote's sticky-note UI).
2. Track task priority, due dates, and completion for a basic
   productivity score.
3. Provide a **resizable code block** (drag width/height) that renders
   pasted code in a VS Code–style view with syntax highlighting —
   the app's primary feature.
4. Keep the stack minimal enough for a college-level project.

## Software Requirements (revised)
- **Backend:** Python + Flask (lightweight, beginner-friendly framework)
- **Frontend:** HTML, CSS, vanilla JavaScript (fetch API, no build step)
- **Templating:** Jinja2
- **Database:** SQLite (via Python's built-in `sqlite3`) — zero setup,
  ideal for a college project; schema is the same shape as the original
  PostgreSQL design so it can be swapped later if needed
- **Code view:** CodeMirror 5 (loaded from CDN) for VS Code–style
  syntax highlighting inside the resizable block
- **IDE:** Visual Studio Code

## Hardware Requirements
- Any laptop/desktop able to run Python 3.9+ (no special hardware needed
  for a project this size)

## Design Reference
Layout and interaction patterns are inspired by **ColorNote**
(colornote.com): a grid of color-coded sticky notes, a floating "add"
button, and a minimal, distraction-free board.

## Core Modules
- **Authentication:** register/login/logout, hashed passwords, per-user
  data isolation.
- **Task Management:** create/edit/delete tasks with title, priority
  (low/medium/high), due date, and completion toggle.
- **Notes & Code Block (headline feature):** create plain notes or
  **code notes**. A code note opens a CodeMirror editor block that:
  - is resizable by dragging its bottom-right corner (width + height),
  - auto-detects/lets the user pick a language for syntax highlighting,
  - preserves exact indentation and formatting on save and reload.
- **Productivity Score:** percentage of completed vs. total/overdue
  tasks, shown on the dashboard.
- **Color coding:** every task/note has a pastel color tag, ColorNote-style.

## Expected Output
A working local web app where a student can log in, keep a color-coded
board of tasks and notes, and — as the centerpiece — paste code into a
resizable, VS Code–style block that keeps formatting and highlights
syntax.

## Future Upgrades (unchanged from original scope)
- One-click export of code snippets to GitHub
- Pomodoro timer linked to tasks
- Push/email reminders and custom tags (#urgent, #exam)
