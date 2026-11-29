// Note-Nest — focused workspace UI, no build step.

const COLORS = ["yellow", "pink", "blue", "green", "purple", "grey"];
const CM_MODE_BY_LANG = {
  python: "python",
  javascript: "javascript",
  cpp: "text/x-c++src",
  c: "text/x-csrc",
  java: "text/x-java",
  htmlmixed: "htmlmixed",
  css: "css",
  sql: "text/x-sql",
  plaintext: "text/plain",
};
const LANG_LABELS = {
  python: "Python", javascript: "JavaScript", cpp: "C++", c: "C", java: "Java",
  htmlmixed: "HTML", css: "CSS", sql: "SQL", plaintext: "Plain text",
};
const PRIORITY_WEIGHT = { high: 0, medium: 1, low: 2 };

let tasks = [];
let notes = [];
let images = [];
let currentImage = null;
let activeTab = "tasks";
let taskFilter = "all";
let taskPriorityFilter = "all";
let taskSort = "smart";
let noteFilter = "all";
let noteFolderFilter = "all";
let noteSort = "updated";
let globalQuery = "";

let editingTaskId = null;
let editingNoteId = null;
let selectedTaskColor = "yellow";
let selectedNoteColor = "blue";
let folders = [];
let currentFolderId = null;
let treeCollapsed = new Set();
let currentNote = null;
let isMaximized = false;
let formEditor = null;
let viewEditors = [];

let editorBlocks = [];
let blockEditors = new Map();
let activeBlockId = null;
let blockCounter = 0;
let noteDirty = false;

async function api(path, options = {}) {
  const hasBody = options.body !== undefined && options.body !== null;
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers = { ...(hasBody && !isFormData ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
  const res = await fetch(path, { ...options, headers, credentials: "same-origin" });

  if (res.status === 401) {
    window.location.href = "/login?session=expired";
    throw new Error("Your login session expired. Please log in again.");
  }

  const contentType = res.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await res.json().catch(() => ({}))
    : await res.text().catch(() => "");

  if (!res.ok) {
    const message = typeof body === "object" && body?.error ? body.error : (body || `Request failed (${res.status})`);
    throw new Error(message);
  }

  return res.status === 204 ? null : body;
}

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

function isOverdue(task) {
  return !task.completed && !!task.due_date && task.due_date < todayIso();
}

function todayIso() {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return "";
  const d = new Date(`${value}T00:00:00`);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatDateTime(value) {
  if (!value) return "";
  const d = new Date(value.replace(" ", "T") + (value.includes("Z") ? "" : "Z"));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function relativeUpdated(value) {
  if (!value) return "";
  const d = new Date(value.replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return "";
  const diff = Math.max(0, Date.now() - d.getTime());
  const min = Math.floor(diff / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function noteBlocks(note) {
  try {
    const parsed = JSON.parse(note.content || "");
    if (parsed?.version === 1 && Array.isArray(parsed.blocks)) return parsed.blocks;
  } catch (_) {}
  return note.is_code
    ? [{ type: "code", content: note.content || "", language: note.language || "plaintext", width: note.width || 640, height: note.height || 220 }]
    : [{ type: "text", content: note.content || "" }];
}

function notePreview(note) {
  const blocks = noteBlocks(note);
  const first = blocks.find((b) => String(b.content || "").trim());
  if (!first) return "Empty note";
  const content = String(first.content || "").replace(/\s+/g, " ").trim();
  return first.type === "code" ? `${LANG_LABELS[first.language] || first.language || "Code"} · ${content}` : content;
}

function countNoteWords(note) {
  return noteBlocks(note).reduce((sum, b) => sum + ((String(b.content || "").trim().match(/\S+/g) || []).length), 0);
}

function filteredTasks() {
  const query = globalQuery.trim().toLowerCase();
  let list = tasks.filter((t) => {
    if (taskFilter === "active" && t.completed) return false;
    if (taskFilter === "today" && (t.completed || t.due_date !== todayIso())) return false;
    if (taskFilter === "overdue" && !isOverdue(t)) return false;
    if (taskFilter === "completed" && !t.completed) return false;
    if (taskPriorityFilter !== "all" && t.priority !== taskPriorityFilter) return false;
    if (!query) return true;
    return `${t.title} ${t.details || ""} ${t.priority}`.toLowerCase().includes(query);
  });

  list.sort((a, b) => {
    if (taskSort === "title") return a.title.localeCompare(b.title);
    if (taskSort === "priority") return PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority] || Number(a.completed) - Number(b.completed);
    if (taskSort === "newest") return String(b.created_at).localeCompare(String(a.created_at));
    if (taskSort === "due") return (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31");
    return Number(a.completed) - Number(b.completed) || Number(isOverdue(b)) - Number(isOverdue(a)) || PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority] || (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31");
  });
  return list;
}

function filteredNoteItems() {
  const query = globalQuery.trim().toLowerCase();
  const items = [];

  if (noteFilter !== "image") {
    notes.forEach((note) => {
      // A file's type is the type it was created as, not the block types it contains.
      if (noteFilter === "pinned" && !note.pinned) return;
      if (noteFilter === "text" && !!note.is_code) return;
      if (noteFilter === "code" && !note.is_code) return;
      if (currentFolderId !== null && Number(note.folder_id) !== Number(currentFolderId)) return;
      if (noteFolderFilter !== "all" && Number(note.folder_id || 0) !== Number(noteFolderFilter)) return;
      const searchable = `${note.title} ${getFolderPath(note.folder_id).map((folder) => folder.name).join(" ")} ${notePreview(note)}`.toLowerCase();
      if (query && !searchable.includes(query)) return;
      items.push({ kind: "note", data: note, created_at: note.created_at, updated_at: note.updated_at });
    });
  }

  const includeImages = noteFilter === "image" || (noteFilter === "all" && noteFolderFilter === "all" && currentFolderId === null);
  if (includeImages && (noteFilter === "image" || noteFilter === "all")) {
    images.forEach((image) => {
      if (query && !String(image.original_name || "").toLowerCase().includes(query)) return;
      items.push({ kind: "image", data: image, created_at: image.created_at, updated_at: image.created_at });
    });
  }

  items.sort((a, b) => {
    if (noteSort === "title") return String(a.data.title || a.data.original_name || "").localeCompare(String(b.data.title || b.data.original_name || ""));
    if (noteSort === "newest") return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    return String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || ""));
  });
  return items;
}

async function loadAll() {
  try {
    const [t, n, f, i] = await Promise.all([api("/api/tasks"), api("/api/notes"), api("/api/folders"), api("/api/images")]);
    tasks = t || [];
    notes = n || [];
    folders = f || [];
    images = i || [];
    populateNoteFolderFilter();
    renderTasks();
    renderNotes();
    renderDirectoryBar();
    updateSummary();
    updateCounts();
  } catch (err) {
    console.error(err);
    showToast(err.message || "Could not load workspace", "error");
  }
}

function updateCounts() {
  document.getElementById("taskTabCount").textContent = tasks.filter((t) => !t.completed).length;
  document.getElementById("noteTabCount").textContent = notes.length + images.length;
}

function updateSummary() {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.completed).length;
  const open = total - completed;
  const overdue = tasks.filter(isOverdue).length;
  const due = tasks.filter((t) => !t.completed && t.due_date === todayIso()).length;

  const openLabel = document.getElementById("summaryOpenLabel");
  const dueLabel = document.getElementById("summaryDueLabel");
  const overdueLabel = document.getElementById("summaryOverdueLabel");
  const notesLabel = document.getElementById("summaryNotesLabel");
  const latestLink = document.getElementById("summaryLatestLink");

  if (activeTab === "notes") {
    const allItems = [
      ...notes.map((note) => ({ kind: "note", data: note, date: note.created_at || "" })),
      ...images.map((image) => ({ kind: "image", data: image, date: image.created_at || "" })),
    ];
    openLabel.textContent = "Notes & files";
    dueLabel.textContent = "Folders";
    overdueLabel.textContent = "Added this week";
    notesLabel.textContent = "Pinned Notes";
    document.getElementById("summaryOpen").textContent = allItems.length;
    document.getElementById("summaryDue").textContent = folders.length;
    const now = Date.now();
    const recent = allItems.filter((item) => {
      const dateValue = new Date(String(item.date).replace(" ", "T") + "Z");
      return !Number.isNaN(dateValue.getTime()) && now - dateValue.getTime() <= 7 * 24 * 60 * 60 * 1000;
    }).length;
    document.getElementById("summaryOverdue").textContent = recent;
    allItems.sort((a, b) => String(b.date).localeCompare(String(a.date)) || Number(b.data.id) - Number(a.data.id));
    const latest = allItems[0];
    latestLink.hidden = !latest;
    latestLink.textContent = latest ? `Open: ${latest.data.title || latest.data.original_name}` : "No items yet";
    latestLink.title = latest ? `Open ${latest.data.title || latest.data.original_name}` : "No items yet";
    latestLink.onclick = latest ? () => latest.kind === "image" ? openImageViewer(latest.data) : updateRoute(noteHash(latest.data.id)) : null;
    document.getElementById("summaryNotes").textContent = notes.filter((note) => !!note.pinned).length;
  } else {
    openLabel.textContent = "Open";
    dueLabel.textContent = "Due today";
    overdueLabel.textContent = "Overdue";
    notesLabel.textContent = "Notes";
    document.getElementById("summaryOpen").textContent = open;
    document.getElementById("summaryDue").textContent = due;
    document.getElementById("summaryOverdue").textContent = overdue;
    document.getElementById("summaryNotes").textContent = notes.length + images.length;
    latestLink.hidden = true;
    latestLink.textContent = "";
    latestLink.onclick = null;
  }

  const score = total ? Math.round((completed / total) * 100) : 0;
  document.getElementById("scoreValue").textContent = `${score}%`;
  const circumference = 106.8;
  document.getElementById("scoreRingFg").style.strokeDashoffset = String(circumference - (circumference * score) / 100);
  document.getElementById("clearCompletedBtn").hidden = completed === 0;
}

function renderTasks() {
  const board = document.getElementById("tasksBoard");
  board.innerHTML = "";
  filteredTasks().forEach((task) => board.appendChild(buildTaskCard(task)));
  updateEmptyState();
}

function buildTaskCard(task) {
  const card = el("article", `card task-card card--${task.color}${task.completed ? " card--completed" : ""}`);
  const head = el("div", "card-head");
  const check = el("label", "task-check");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = !!task.completed;
  checkbox.addEventListener("change", () => toggleTask(task.id, checkbox.checked));
  check.appendChild(checkbox);
  head.appendChild(check);

  const actions = el("div", "card-actions");
  const editBtn = el("button", "icon-btn", "✎");
  editBtn.type = "button"; editBtn.title = "Edit task"; editBtn.addEventListener("click", () => openTaskModal(task));
  const delBtn = el("button", "icon-btn icon-btn--danger", "×");
  delBtn.type = "button"; delBtn.title = "Delete task"; delBtn.addEventListener("click", () => deleteTask(task.id));
  actions.append(editBtn, delBtn);
  head.appendChild(actions);
  card.appendChild(head);

  const title = el("h3", `card-title${task.completed ? " card-title--done" : ""}`, escapeHtml(task.title));
  card.appendChild(title);
  if (task.details) card.appendChild(el("p", "card-preview", escapeHtml(task.details)));

  const meta = el("div", "card-meta");
  meta.appendChild(el("span", `badge badge--${task.priority}`, task.priority));
  if (task.due_date) meta.appendChild(el("span", `badge${isOverdue(task) ? " badge--overdue" : task.due_date === todayIso() ? " badge--today" : ""}`, isOverdue(task) ? `Overdue · ${formatDate(task.due_date)}` : task.due_date === todayIso() ? "Due today" : formatDate(task.due_date)));
  card.appendChild(meta);
  return card;
}

function renderNotes() {
  const board = document.getElementById("notesBoard");
  board.innerHTML = "";
  const directoryView = noteFilter === "all" && !globalQuery.trim() && noteFolderFilter === "all";

  board.classList.toggle("board--image-items", noteFilter === "image");
  if (noteFilter === "image") board.style.setProperty("--image-columns", document.getElementById("imageLayout").value);
  else board.style.removeProperty("--image-columns");

  if (directoryView) {
    const children = childFolders(currentFolderId);
    if (children.length) {
      board.appendChild(el("div", "notes-view-title", currentFolderId === null ? "FOLDERS" : "SUBFOLDERS"));
      children.forEach((folder) => board.appendChild(buildFolderCard(folder)));
    }

    const directItems = filteredNoteItems();
    if (directItems.length) {
      board.appendChild(el("div", "notes-view-title notes-view-title--notes", currentFolderId === null ? "ALL NOTES & FILES" : "NOTES & FILES"));
      directItems.forEach((item) => board.appendChild(item.kind === "image" ? buildImageCard(item.data) : buildNoteCard(item.data)));
    }
  } else {
    filteredNoteItems().forEach((item) => board.appendChild(item.kind === "image" ? buildImageCard(item.data) : buildNoteCard(item.data)));
  }

  renderDirectoryBar();
  updateEmptyState();
}

function buildNoteCard(note) {
  const card = el("article", `card note-card note-card--compact card--${note.color}`);
  const head = el("div", "card-head");
  const titleWrap = el("div", "note-card-title-wrap");
  titleWrap.appendChild(el("span", "note-type", note.is_code ? "</>" : "Aa"));
  titleWrap.appendChild(el("h3", "card-title", escapeHtml(note.title)));
  if (note.pinned) titleWrap.appendChild(el("span", "pin-mark", "★"));
  head.appendChild(titleWrap);

  const actions = el("div", "card-actions");
  const pinBtn = el("button", `icon-btn${note.pinned ? " icon-btn--pinned" : ""}`, note.pinned ? "★" : "☆");
  pinBtn.type = "button"; pinBtn.title = note.pinned ? "Unpin note" : "Pin note";
  pinBtn.addEventListener("click", (event) => { event.stopPropagation(); togglePin(note); });
  const editBtn = el("button", "icon-btn", "✎");
  editBtn.type = "button"; editBtn.title = "Edit item";
  editBtn.addEventListener("click", async (event) => { event.stopPropagation(); await openNoteWindowEdit(note); });
  const delBtn = el("button", "icon-btn icon-btn--danger", "×");
  delBtn.type = "button"; delBtn.title = "Delete item";
  delBtn.addEventListener("click", (event) => { event.stopPropagation(); deleteNote(note.id); });
  actions.append(pinBtn, editBtn, delBtn);
  head.appendChild(actions);
  card.appendChild(head);
  card.title = `Open ${note.title}`;
  card.setAttribute("role", "button");
  card.tabIndex = 0;
  card.addEventListener("click", () => openNoteWindowView(note));
  card.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openNoteWindowView(note); } });
  return card;
}

function buildImageCard(image) {
  const card = el("article", "card note-card note-card--compact image-file-card");
  const head = el("div", "card-head");
  const titleWrap = el("div", "note-card-title-wrap");
  titleWrap.appendChild(el("span", "note-type note-type--image", "▧"));
  titleWrap.appendChild(el("h3", "card-title", escapeHtml(image.original_name || "Image")));
  head.appendChild(titleWrap);
  card.appendChild(head);
  card.title = `Open ${image.original_name || "image"}`;
  card.setAttribute("role", "button");
  card.tabIndex = 0;
  card.addEventListener("click", () => openImageViewer(image));
  card.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openImageViewer(image); } });
  return card;
}


function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


function openImageViewer(image) {
  currentImage = image;
  document.getElementById("imageViewerTitle").textContent = image.original_name;
  document.getElementById("imageViewerImage").src = image.url;
  document.getElementById("imageViewerImage").alt = image.original_name;
  document.getElementById("imageViewerMeta").textContent = `${formatBytes(image.size_bytes)} · ${image.mime_type}`;
  document.getElementById("imageViewerOverlay").hidden = false;
}

function closeImageViewer() {
  document.getElementById("imageViewerOverlay").hidden = true;
  document.getElementById("imageViewerImage").src = "";
  currentImage = null;
}

async function deleteCurrentImage() {
  if (!currentImage || !confirm(`Delete “${currentImage.original_name}”?`)) return;
  await api(`/api/images/${currentImage.id}`, { method: "DELETE" });
  closeImageViewer();
  await loadAll();
  showToast("Image deleted");
}

async function uploadImages(files) {
  const selected = Array.from(files || []);
  if (!selected.length) return;
  const body = new FormData();
  selected.forEach((file) => body.append("files", file));
  try {
    const result = await api("/api/images", { method: "POST", body });
    setTab("notes");
    setNoteFilter("image");
    await loadAll();
    showToast(`${result.length} image${result.length === 1 ? "" : "s"} added`);
  } catch (error) {
    showToast(error.message || "Could not upload images", "error");
  } finally {
    document.getElementById("imageUploadInput").value = "";
  }
}

function updateEmptyState() {
  const state = document.getElementById("emptyState");
  if (activeTab === "guide") { state.hidden = true; return; }

  const tasksBoard = document.getElementById("tasksBoard");
  const notesBoard = document.getElementById("notesBoard");
  tasksBoard.classList.remove("board--hidden-for-empty");
  notesBoard.classList.remove("board--hidden-for-empty");
  let visibleCount = 0;

  if (activeTab === "tasks") {
    visibleCount = filteredTasks().length;
    tasksBoard.classList.toggle("board--hidden-for-empty", visibleCount === 0);
  } else {
    const directoryView = noteFilter === "all" && !globalQuery.trim() && noteFolderFilter === "all";
    if (directoryView) {
      visibleCount = childFolders(currentFolderId).length + filteredNoteItems().length;
    } else {
      visibleCount = filteredNoteItems().length;
    }
    notesBoard.classList.toggle("board--hidden-for-empty", visibleCount === 0);
  }

  state.hidden = visibleCount !== 0;
  if (visibleCount !== 0) return;
  const emptyTitle = document.getElementById("emptyTitle");
  const emptyText = document.getElementById("emptyText");
  if (activeTab === "tasks") {
    emptyTitle.textContent = globalQuery ? "No matches" : "No tasks here";
    emptyText.innerHTML = globalQuery ? "Try a different search or clear the filters." : "Use the <strong>+ Add</strong> button above to create a task.";
  } else if (globalQuery.trim()) {
    emptyTitle.textContent = "No matching items";
    emptyText.textContent = "Try another title or clear the search.";
  } else if (noteFilter === "image") {
    emptyTitle.textContent = "No images yet";
    emptyText.innerHTML = "Use <strong>+ Add → Image</strong> to store your first reference image.";
  } else if (noteFilter === "code") {
    emptyTitle.textContent = "No code items here";
    emptyText.innerHTML = "Use <strong>+ Add → Code snippet</strong> to save your first code item.";
  } else if (noteFilter === "text") {
    emptyTitle.textContent = "No text items here";
    emptyText.innerHTML = "Use <strong>+ Add → Text note</strong> to write your first note.";
  } else if (noteFilter === "pinned") {
    emptyTitle.textContent = "No pinned notes";
    emptyText.textContent = "Pin a note or code item to find it here quickly.";
  } else if (currentFolderId !== null) {
    emptyTitle.textContent = "Folder is empty";
    emptyText.innerHTML = "Add a <strong>note</strong>, <strong>code item</strong>, or create a <strong>subfolder</strong> here.";
  } else {
    emptyTitle.textContent = "No folders here";
    emptyText.innerHTML = "Create a <strong>folder</strong>, or use a type filter to browse your notes and files.";
  }
}

function setNoteFilter(filter) {
  noteFilter = ["all", "pinned", "text", "image", "code"].includes(filter) ? filter : "all";
  if (noteFilter === "image") {
    currentFolderId = null;
    noteFolderFilter = "all";
    document.getElementById("noteFolderFilter").value = "all";
  }
  document.querySelectorAll("[data-note-filter]").forEach((button) => {
    button.classList.toggle("filter-chip--active", button.dataset.noteFilter === noteFilter);
  });
  const imageMode = noteFilter === "image";
  document.getElementById("directoryBtn").hidden = activeTab !== "notes" || imageMode;
  document.getElementById("noteFolderFilter").hidden = imageMode;
  document.getElementById("imageLayout").hidden = !imageMode;
  document.getElementById("imageLayoutLabel").hidden = !imageMode;
  renderNotes();
  updateSummary();
}

function setTab(tab) {
  activeTab = ["tasks", "notes", "guide"].includes(tab) ? tab : "tasks";
  document.querySelectorAll(".workspace-tab").forEach((button) => {
    const active = button.dataset.tab === activeTab;
    button.classList.toggle("workspace-tab--active", active);
    button.setAttribute("aria-selected", String(active));
  });

  const tasksVisible = activeTab === "tasks";
  const notesVisible = activeTab === "notes";
  const guideVisible = activeTab === "guide";
  document.getElementById("directoryBtn").hidden = !notesVisible || noteFilter === "image";
  document.getElementById("workspaceAddBtn").hidden = guideVisible;
  document.querySelector('[data-add="task"]').hidden = !tasksVisible;
  ["note", "code", "image", "folder"].forEach((kind) => {
    document.querySelector(`[data-add="${kind}"]`).hidden = !notesVisible;
  });
  document.querySelector(".heading-actions").hidden = guideVisible;

  const taskControls = document.getElementById("taskControls");
  const noteControls = document.getElementById("noteControls");
  document.getElementById("tasksBoard").classList.toggle("board--hidden", !tasksVisible);
  document.getElementById("notesBoard").classList.toggle("board--hidden", !notesVisible);
  document.getElementById("guidePanel").hidden = !guideVisible;
  document.getElementById("summaryStrip").hidden = guideVisible;
  taskControls.hidden = !tasksVisible;
  noteControls.hidden = !notesVisible;
  [taskControls, noteControls].forEach((control) => control.classList.toggle("control-bar--hidden", control.hidden));
  taskControls.setAttribute("aria-hidden", String(!tasksVisible));
  noteControls.setAttribute("aria-hidden", String(!notesVisible));
  document.getElementById("summaryStrip").classList.toggle("summary-strip--notes", notesVisible);

  const eyebrow = document.getElementById("sectionEyebrow");
  const title = document.getElementById("sectionTitle");
  const subtitle = document.getElementById("sectionSubtitle");
  if (guideVisible) {
    eyebrow.textContent = "GETTING STARTED";
    title.textContent = "Meet your workspace";
    subtitle.textContent = "A friendly, visual tour of the tools waiting inside Note-Nest.";
  } else if (tasksVisible) {
    eyebrow.textContent = "TODAY'S WORKSPACE";
    title.textContent = "Your tasks";
    subtitle.textContent = "Keep the next actions visible and easy to finish.";
  } else {
    eyebrow.textContent = "YOUR KNOWLEDGE BASE";
    title.textContent = "Your notes & files";
    subtitle.textContent = "Keep text, code, and image files together. Open any item to reveal its full contents.";
  }

  document.getElementById("noteFolderFilter").hidden = noteFilter === "image";
  document.getElementById("imageLayout").hidden = noteFilter !== "image";
  document.getElementById("imageLayoutLabel").hidden = noteFilter !== "image";
  renderTasks();
  renderNotes();
  renderDirectoryBar();
  updateSummary();
}

async function toggleTask(id, completed) {
  await api(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ completed }) });
  await loadAll();
}

async function deleteTask(id) {
  if (!confirm("Delete this task?")) return;
  await api(`/api/tasks/${id}`, { method: "DELETE" });
  await loadAll();
}

async function clearCompleted() {
  const count = tasks.filter((t) => t.completed).length;
  if (!count || !confirm(`Remove ${count} completed task${count === 1 ? "" : "s"}?`)) return;
  await api("/api/tasks/clear-completed", { method: "POST", body: "{}" });
  await loadAll();
  showToast("Completed tasks cleared");
}

function buildColorPicker(container, selected, onSelect) {
  container.innerHTML = "";
  COLORS.forEach((color) => {
    const swatch = el("button", `color-swatch color-swatch--${color}${color === selected ? " color-swatch--selected" : ""}`);
    swatch.type = "button"; swatch.title = `${color} color`;
    swatch.addEventListener("click", () => {
      container.querySelectorAll(".color-swatch").forEach((s) => s.classList.remove("color-swatch--selected"));
      swatch.classList.add("color-swatch--selected"); onSelect(color);
    });
    container.appendChild(swatch);
  });
}

function openTaskModal(task) {
  editingTaskId = task ? task.id : null;
  document.getElementById("taskModalTitle").textContent = task ? "Edit task" : "New task";
  document.getElementById("taskTitle").value = task?.title || "";
  document.getElementById("taskDetails").value = task?.details || "";
  document.getElementById("taskPriority").value = task?.priority || "medium";
  document.getElementById("taskDueDate").value = task?.due_date || "";
  selectedTaskColor = task?.color || "yellow";
  buildColorPicker(document.getElementById("taskColorPicker"), selectedTaskColor, (c) => selectedTaskColor = c);
  document.getElementById("taskModalOverlay").hidden = false;
  requestAnimationFrame(() => document.getElementById("taskTitle").focus());
}

function closeTaskModal() { document.getElementById("taskModalOverlay").hidden = true; editingTaskId = null; }

function loadFolders() {
  return api("/api/folders").then((data) => { folders = data || []; });
}

function folderById(folderId) {
  const id = Number(folderId);
  return Number.isFinite(id) && id > 0 ? folders.find((f) => Number(f.id) === id) || null : null;
}

function getFolderPath(folderId) {
  const path = [];
  let current = folderById(folderId);
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    path.unshift(current);
    seen.add(current.id);
    current = folderById(current.parent_id);
  }
  return path;
}

function folderPathLabel(folderId) {
  const path = getFolderPath(folderId);
  return path.length ? path.map((f) => f.name).join(" / ") : "Root";
}

function childFolders(parentId = null) {
  return folders
    .filter((f) => parentId === null ? f.parent_id === null : Number(f.parent_id) === Number(parentId))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function flattenFolders(parentId = null, depth = 0, output = []) {
  childFolders(parentId).forEach((folder) => {
    output.push({ ...folder, depth });
    flattenFolders(folder.id, depth + 1, output);
  });
  return output;
}

function populateFolderSelect(selectedFolderId) {
  const select = document.getElementById("noteFolderSelect");
  select.innerHTML = "";
  select.appendChild(new Option("Unspecified", ""));
  flattenFolders().forEach((folder) => {
    const prefix = "│  ".repeat(folder.depth) + (folder.depth ? "└─ " : "");
    select.appendChild(new Option(`${prefix}${folder.name}`, String(folder.id)));
  });
  select.value = selectedFolderId ? String(selectedFolderId) : "";
}

function populateNoteFolderFilter() {
  const select = document.getElementById("noteFolderFilter");
  const current = noteFolderFilter;
  select.innerHTML = "";
  select.appendChild(new Option("All folders", "all"));
  flattenFolders().forEach((folder) => {
    const prefix = "│  ".repeat(folder.depth) + (folder.depth ? "└─ " : "");
    select.appendChild(new Option(`${prefix}${folder.name}`, String(folder.id)));
  });
  noteFolderFilter = current === "all" || folders.some((f) => String(f.id) === String(current)) ? current : "all";
  select.value = noteFolderFilter;
}

function updateRoute(hash) {
  if (window.location.hash === hash) {
    handleHashRoute();
  } else {
    window.location.hash = hash;
  }
}

function folderHash(folderId) { return folderId === null ? "#root" : `#folder-${folderId}`; }
function noteHash(noteId) { return `#note-${noteId}`; }

function renderDirectoryBar() {
  const bar = document.getElementById("directoryBar");
  if (activeTab !== "notes" || noteFilter === "image") { bar.hidden = true; bar.innerHTML = ""; return; }
  bar.hidden = false;
  bar.innerHTML = "";

  const left = el("div", "directory-bar__left");
  const path = getFolderPath(currentFolderId);
  const root = el("button", `directory-bar__crumb${currentFolderId === null ? " directory-bar__crumb--current" : ""}`, "⌂ Root");
  root.type = "button"; root.title = "Open root directory"; root.addEventListener("click", () => openDirectory());
  left.appendChild(root);
  path.forEach((folder) => {
    left.appendChild(el("span", "directory-bar__sep", "/"));
    const crumb = el("button", `directory-bar__crumb${Number(folder.id) === Number(currentFolderId) ? " directory-bar__crumb--current" : ""}`, escapeHtml(folder.name));
    crumb.type = "button"; crumb.addEventListener("click", () => updateRoute(folderHash(folder.id)));
    left.appendChild(crumb);
  });

  const actions = el("div", "directory-bar__actions");
  const pathText = el("span", "directory-bar__path", folderPathLabel(currentFolderId));
  actions.appendChild(pathText);
  const newFolder = el("button", "directory-bar__action", "+");
  newFolder.type = "button"; newFolder.title = currentFolderId === null ? "Create root folder" : `Create folder inside ${folderById(currentFolderId)?.name || "this folder"}`;
  newFolder.addEventListener("click", () => createFolder(currentFolderId));
  const treeBtn = el("button", "directory-bar__action", "☷");
  treeBtn.type = "button"; treeBtn.title = "Open graphical folder tree"; treeBtn.addEventListener("click", () => openDirectory());
  actions.append(newFolder, treeBtn);
  bar.append(left, actions);
}

function buildFolderCard(folder) {
  const card = el("article", "card folder-card");
  card.setAttribute("role", "button"); card.tabIndex = 0;
  const icon = el("div", "folder-card__icon", "▰");
  card.appendChild(icon);
  card.appendChild(el("h3", "card-title folder-card__title", escapeHtml(folder.name)));
  const count = Number(folder.note_count || 0);
  const subfolderCount = childFolders(folder.id).length;
  const parts = [];
  parts.push(`${count} direct note${count === 1 ? "" : "s"}`);
  if (subfolderCount) parts.push(`${subfolderCount} subfolder${subfolderCount === 1 ? "" : "s"}`);
  card.appendChild(el("p", "folder-card__sub", parts.join(" · ")));
  const meta = el("div", "folder-card__meta");
  meta.appendChild(el("span", "", "Folder"));
  meta.appendChild(el("span", "folder-card__arrow", "›"));
  card.appendChild(meta);
  const open = () => updateRoute(folderHash(folder.id));
  card.addEventListener("click", open);
  card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  return card;
}

function buildTreeFolderRow(folder) {
  const row = el("div", "tree-row");
  const line = el("div", "tree-line");
  const children = [...childFolders(folder.id), ...notes.filter((note) => Number(note.folder_id) === Number(folder.id))];
  const hasChildren = children.length > 0;
  const toggle = el("button", `tree-toggle${hasChildren ? "" : " tree-toggle--empty"}`, hasChildren ? (treeCollapsed.has(Number(folder.id)) ? "›" : "⌄") : "›");
  toggle.type = "button"; toggle.title = hasChildren ? "Expand/collapse" : "";
  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!hasChildren) return;
    const key = Number(folder.id);
    treeCollapsed.has(key) ? treeCollapsed.delete(key) : treeCollapsed.add(key);
    renderDirectoryTree();
  });
  line.appendChild(toggle);

  const node = el("div", "tree-node");
  node.title = `Open ${folderPathLabel(folder.id)}`;
  const icon = el("span", "tree-node__icon", "▰");
  const text = el("span", "tree-node__text");
  text.appendChild(el("span", "tree-node__title", escapeHtml(folder.name)));
  text.appendChild(el("span", "tree-node__meta", `${Number(folder.note_count || 0)} direct note${Number(folder.note_count || 0) === 1 ? "" : "s"}`));
  node.append(icon, text);
  node.addEventListener("click", () => { updateRoute(folderHash(folder.id)); });
  line.appendChild(node);

  const add = el("button", "tree-add", "+");
  add.type = "button"; add.title = `Create folder inside ${folder.name}`;
  add.addEventListener("click", (e) => { e.stopPropagation(); createFolder(folder.id); });
  line.appendChild(add);
  row.appendChild(line);

  if (hasChildren && !treeCollapsed.has(Number(folder.id))) {
    const childrenWrap = el("div", "tree-row-children");
    childFolders(folder.id).forEach((child) => childrenWrap.appendChild(buildTreeFolderRow(child)));
    notes.filter((note) => Number(note.folder_id) === Number(folder.id)).forEach((note) => childrenWrap.appendChild(buildTreeNoteRow(note)));
    row.appendChild(childrenWrap);
  }
  return row;
}

function buildTreeNoteRow(note) {
  const row = el("div", "tree-row tree-note");
  const line = el("div", "tree-line");
  const spacer = el("span", "tree-toggle tree-toggle--empty"); line.appendChild(spacer);
  const node = el("div", "tree-node");
  const icon = el("span", "tree-node__icon tree-node__icon--note", note.is_code ? "</>" : "Aa");
  const text = el("span", "tree-node__text");
  text.appendChild(el("span", "tree-node__title", escapeHtml(note.title)));
  text.appendChild(el("span", "tree-node__meta", note.is_code ? "Code note" : "Text note"));
  node.append(icon, text);
  node.addEventListener("click", () => updateRoute(noteHash(note.id)));
  line.appendChild(node);
  row.appendChild(line);
  return row;
}

function renderDirectoryTree() {
  const tree = document.getElementById("directoryTree");
  tree.innerHTML = "";
  const rootLine = el("div", "tree-line");
  const toggle = el("button", "tree-toggle tree-toggle--empty", "›");
  toggle.type = "button"; rootLine.appendChild(toggle);
  const rootNode = el("div", "tree-node tree-node--root");
  rootNode.title = "Browse root folders";
  rootNode.appendChild(el("span", "tree-node__icon", "⌂"));
  const rootText = el("span", "tree-node__text");
  rootText.appendChild(el("span", "tree-node__title", "Root"));
  rootText.appendChild(el("span", "tree-node__meta", `${childFolders(null).length} folder${childFolders(null).length === 1 ? "" : "s"}`));
  rootNode.appendChild(rootText);
  rootNode.addEventListener("click", () => updateRoute("#root"));
  rootLine.appendChild(rootNode);
  const rootAdd = el("button", "tree-add", "+"); rootAdd.type = "button"; rootAdd.title = "Create root folder"; rootAdd.addEventListener("click", () => createFolder(null));
  rootLine.appendChild(rootAdd);
  tree.appendChild(rootLine);

  const roots = el("div", "tree-root-children");
  childFolders(null).forEach((folder) => roots.appendChild(buildTreeFolderRow(folder)));
  if (!roots.children.length) roots.appendChild(el("div", "tree-empty", "No folders yet. Use + Folder to start organising your notes."));
  tree.appendChild(roots);

  document.getElementById("directoryTitle").textContent = currentFolderId === null ? "Root" : folderById(currentFolderId)?.name || "Folder";
  document.getElementById("directorySubtitle").textContent = currentFolderId === null ? "Browse folders and notes as a visual tree." : folderPathLabel(currentFolderId);
  renderDirectoryBreadcrumbs();
}

function renderDirectoryBreadcrumbs() {
  const host = document.getElementById("directoryBreadcrumbs");
  host.innerHTML = "";
  const parts = [{ id: null, name: "Root" }, ...getFolderPath(currentFolderId)];
  parts.forEach((part, index) => {
    if (index) host.appendChild(el("span", "directory-breadcrumb__sep", "/"));
    const button = el("button", `directory-breadcrumb${index === parts.length - 1 ? " directory-breadcrumb--current" : ""}`, escapeHtml(part.name));
    button.type = "button"; button.addEventListener("click", () => updateRoute(part.id === null ? "#root" : folderHash(part.id)));
    host.appendChild(button);
  });
}

function openDirectory() {
  setTab("notes");
  setNoteFilter("all");
  renderDirectoryTree();
  document.getElementById("directoryOverlay").hidden = false;
  if (window.location.hash !== "#root") window.location.hash = "#root";
}

function closeDirectory() {
  document.getElementById("directoryOverlay").hidden = true;
}

async function createFolder(parentId = null, options = {}) {
  const parent = parentId === null ? null : folderById(parentId);
  const label = parent ? `inside ${parent.name}` : "at the root";
  const name = window.prompt(`Folder name ${label}:`, "New folder");
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed) { showToast("Folder name is required", "error"); return; }
  try {
    const created = await api("/api/folders", { method: "POST", body: JSON.stringify({ name: trimmed, parent_id: parentId }) });
    await loadAll();
    renderDirectoryTree();
    if (options.selectInEditor) {
      populateFolderSelect(created.id);
      document.getElementById("noteFolderSelect").value = String(created.id);
      noteDirty = true;
    }
    showToast("Folder created");
  } catch (err) {
    showToast(err.message || "Could not create folder", "error");
  }
}

async function handleHashRoute() {
  const hash = window.location.hash || "";
  if (hash === "#root") {
    currentFolderId = null;
    setTab("notes");
    setNoteFilter("all");
    renderDirectoryBar();
    renderNotes();
    openDirectory();
    return;
  }
  const folderMatch = hash.match(/^#folder-(\d+)$/);
  if (folderMatch) {
    const folder = folderById(Number(folderMatch[1]));
    if (!folder) return;
    currentFolderId = Number(folder.id);
    noteFolderFilter = "all";
    document.getElementById("noteFolderFilter").value = "all";
    setTab("notes");
    setNoteFilter("all");
    closeDirectory();
    renderDirectoryBar();
    renderNotes();
    return;
  }
  const noteMatch = hash.match(/^#note-(\d+)$/);
  if (noteMatch) {
    const note = notes.find((n) => Number(n.id) === Number(noteMatch[1]));
    if (!note) return;
    currentFolderId = note.folder_id ? Number(note.folder_id) : null;
    noteFolderFilter = "all";
    document.getElementById("noteFolderFilter").value = "all";
    setTab("notes");
    setNoteFilter(note.is_code ? "code" : "text");
    closeDirectory();
    renderDirectoryBar();
    renderNotes();
    openNoteWindowView(note, false);
  }
}

function makeBlock(type = "text", data = {}) {
  blockCounter += 1;
  return { id: `block-${Date.now()}-${blockCounter}`, type, content: data.content || "", language: data.language || "python", width: Math.max(320, Number(data.width) || 640), height: Math.max(140, Number(data.height) || 220) };
}

function parseNoteBlocks(note) {
  let parsed = null;
  try { parsed = JSON.parse(note.content || ""); } catch (_) {}
  if (parsed?.version === 1 && Array.isArray(parsed.blocks)) return parsed.blocks.map((b) => makeBlock(b.type === "code" ? "code" : "text", b));
  return note.is_code ? [makeBlock("code", { content: note.content || "", language: note.language || "python", width: note.width || 640, height: note.height || 220 })] : [makeBlock("text", { content: note.content || "" })];
}

function serializeBlocks() { return JSON.stringify({ version: 1, blocks: editorBlocks.map(({ id, ...block }) => block) }); }

function syncEditorsToBlocks() {
  blockEditors.forEach((cm, id) => {
    const block = editorBlocks.find((b) => b.id === id);
    if (block) block.content = cm.getValue();
  });
  document.querySelectorAll("#blockEditor .note-code-block").forEach((wrap) => {
    const block = editorBlocks.find((b) => b.id === wrap.dataset.blockId);
    if (block) { block.width = Math.max(320, Math.round(wrap.offsetWidth)); block.height = Math.max(140, Math.round(wrap.offsetHeight)); }
  });
  document.querySelectorAll("#blockEditor .note-text-block").forEach((textarea) => {
    const block = editorBlocks.find((b) => b.id === textarea.dataset.blockId);
    if (block) block.content = textarea.value;
  });
  noteDirty = true;
  updateEditorStats();
}

function destroyBlockEditors() {
  blockEditors.forEach((cm) => cm.getWrapperElement()?.remove());
  blockEditors.clear();
}

function setActiveBlock(id) {
  activeBlockId = id;
  document.querySelectorAll("#blockEditor .note-block").forEach((node) => node.classList.toggle("note-block--active", node.dataset.blockId === id));
}

function insertBlock(type, afterId = activeBlockId) {
  syncEditorsToBlocks();
  const block = makeBlock(type);
  if (!editorBlocks.length) editorBlocks.push(block);
  else {
    const index = editorBlocks.findIndex((b) => b.id === afterId);
    if (index >= 0) editorBlocks.splice(index + 1, 0, block); else editorBlocks.push(block);
  }
  renderBlockEditor(); setActiveBlock(block.id);
  requestAnimationFrame(() => {
    const node = document.querySelector(`[data-block-id="${block.id}"]`);
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (type === "text") node?.querySelector("textarea")?.focus(); else blockEditors.get(block.id)?.focus();
  });
}

function removeBlock(id) {
  syncEditorsToBlocks();
  editorBlocks = editorBlocks.length <= 1 ? [makeBlock("text")] : editorBlocks.filter((b) => b.id !== id);
  renderBlockEditor();
}

function moveBlock(id, direction) {
  syncEditorsToBlocks();
  const index = editorBlocks.findIndex((b) => b.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= editorBlocks.length) return;
  [editorBlocks[index], editorBlocks[target]] = [editorBlocks[target], editorBlocks[index]];
  renderBlockEditor(); setActiveBlock(id);
}

function duplicateBlock(id) {
  syncEditorsToBlocks();
  const source = editorBlocks.find((b) => b.id === id);
  if (!source) return;
  const copy = makeBlock(source.type, source);
  copy.id = `block-${Date.now()}-${++blockCounter}`;
  const index = editorBlocks.findIndex((b) => b.id === id);
  editorBlocks.splice(index + 1, 0, copy);
  renderBlockEditor(); setActiveBlock(copy.id);
}

function createBlockShell(block) {
  const shell = el("section", "note-block");
  shell.dataset.blockId = block.id;
  shell.addEventListener("mousedown", () => setActiveBlock(block.id));

  const header = el("div", "note-block-header");
  header.appendChild(el("span", "drag-grip", "⋮⋮"));
  header.appendChild(el("span", "note-block-label", block.type === "code" ? "Code" : "Text"));
  const inlineAdd = el("button", "block-add-inline", "+");
  inlineAdd.type = "button"; inlineAdd.title = "Add block after";
  inlineAdd.addEventListener("click", (e) => { e.stopPropagation(); openInsertMenu(header, block.id); });
  header.appendChild(inlineAdd);
  const actions = el("div", "note-block-actions");
  const up = el("button", "block-action-btn", "↑"); up.type = "button"; up.title = "Move up"; up.addEventListener("click", () => moveBlock(block.id, -1));
  const down = el("button", "block-action-btn", "↓"); down.type = "button"; down.title = "Move down"; down.addEventListener("click", () => moveBlock(block.id, 1));
  const duplicate = el("button", "block-action-btn", "⧉"); duplicate.type = "button"; duplicate.title = "Duplicate"; duplicate.addEventListener("click", () => duplicateBlock(block.id));
  const remove = el("button", "block-action-btn block-action-btn--danger", "×"); remove.type = "button"; remove.title = "Delete block"; remove.addEventListener("click", () => removeBlock(block.id));
  actions.append(up, down, duplicate, remove); header.appendChild(actions); shell.appendChild(header);

  if (block.type === "text") {
    const textarea = document.createElement("textarea");
    textarea.className = "note-text-block"; textarea.dataset.blockId = block.id; textarea.placeholder = "Write your thoughts, explanation, checklist, or study notes…"; textarea.value = block.content;
    textarea.addEventListener("input", () => { block.content = textarea.value; noteDirty = true; updateEditorStats(); });
    shell.appendChild(textarea);
  } else {
    const codeToolbar = el("div", "code-block-toolbar");
    codeToolbar.appendChild(el("span", "code-toolbar-label", "CODE"));
    const select = document.createElement("select"); select.className = "code-language-select";
    Object.entries(LANG_LABELS).forEach(([value, label]) => select.appendChild(new Option(label, value)));
    select.value = LANG_LABELS[block.language] ? block.language : "python";
    select.addEventListener("change", () => { block.language = select.value; const cm = blockEditors.get(block.id); if (cm) cm.setOption("mode", CM_MODE_BY_LANG[block.language]); noteDirty = true; });
    codeToolbar.appendChild(select);
    codeToolbar.appendChild(el("span", "code-size-hint", "Drag corner to resize"));
    shell.appendChild(codeToolbar);

    const wrap = el("div", "note-code-block");
    wrap.style.width = `${block.width}px`; wrap.style.height = `${block.height}px`; wrap.dataset.blockId = block.id;
    const textarea = document.createElement("textarea");
    const host = el("div", "note-code-host"); host.appendChild(textarea); wrap.appendChild(host); shell.appendChild(wrap);
    const cm = CodeMirror.fromTextArea(textarea, { mode: CM_MODE_BY_LANG[block.language], theme: "dracula", lineNumbers: true, lineWrapping: false, tabSize: 2, indentUnit: 2, viewportMargin: Infinity });
    cm.setValue(block.content || "");
    cm.on("change", () => { block.content = cm.getValue(); noteDirty = true; updateEditorStats(); });
    blockEditors.set(block.id, cm);
    const observer = new ResizeObserver(() => { cm.setSize("100%", "100%"); block.width = Math.max(320, Math.round(wrap.offsetWidth)); block.height = Math.max(140, Math.round(wrap.offsetHeight)); noteDirty = true; });
    observer.observe(wrap);
  }
  return shell;
}

function openInsertMenu(anchor, afterId) {
  document.querySelectorAll(".block-menu").forEach((m) => m.remove());
  const menu = el("div", "block-menu");
  const textBtn = el("button", "", "Text"); textBtn.type = "button"; textBtn.addEventListener("click", () => { menu.remove(); insertBlock("text", afterId); });
  const codeBtn = el("button", "", "Code"); codeBtn.type = "button"; codeBtn.addEventListener("click", () => { menu.remove(); insertBlock("code", afterId); });
  menu.append(textBtn, codeBtn); anchor.appendChild(menu);
  setTimeout(() => document.addEventListener("click", function close(e) { if (!menu.contains(e.target) && e.target !== anchor) { menu.remove(); document.removeEventListener("click", close); } }, { once: false }), 0);
}

function renderBlockToolbar() {
  const toolbar = document.getElementById("blockToolbar");
  toolbar.innerHTML = "";
  toolbar.appendChild(el("span", "editor-toolbar-title", "EDITOR"));
  const count = el("span", "editor-toolbar-count", `${editorBlocks.length} block${editorBlocks.length === 1 ? "" : "s"}`); toolbar.appendChild(count);
  const spacer = el("span", "editor-toolbar-spacer"); toolbar.appendChild(spacer);
  const textBtn = el("button", "editor-add-btn", "+ Text"); textBtn.type = "button"; textBtn.addEventListener("click", () => insertBlock("text"));
  const codeBtn = el("button", "editor-add-btn editor-add-btn--code", "+ Code"); codeBtn.type = "button"; codeBtn.addEventListener("click", () => insertBlock("code"));
  toolbar.append(textBtn, codeBtn);
}

function renderBlockEditor() {
  syncEditorsToBlocks();
  destroyBlockEditors();
  const host = document.getElementById("blockEditor"); host.innerHTML = "";
  renderBlockToolbar();
  editorBlocks.forEach((block) => host.appendChild(createBlockShell(block)));
  setActiveBlock(activeBlockId || editorBlocks[0]?.id);
  updateEditorStats();
}

function updateEditorStats() {
  const words = editorBlocks.reduce((sum, b) => sum + ((String(b.content || "").trim().match(/\S+/g) || []).length), 0);
  document.getElementById("blockCountLabel").textContent = `${editorBlocks.length} block${editorBlocks.length === 1 ? "" : "s"}`;
  document.getElementById("wordCountLabel").textContent = `${words} word${words === 1 ? "" : "s"}`;
}

function setWindowTitle(text) { document.getElementById("windowTitleText").textContent = text || "Note"; }
function showNoteOverlay() { document.getElementById("noteModalOverlay").hidden = false; document.getElementById("minimizedBar").hidden = true; }
function minimizeWindow() { document.getElementById("minimizedTitle").textContent = document.getElementById("windowTitleText").textContent || "Note"; document.getElementById("noteModalOverlay").hidden = true; document.getElementById("minimizedBar").hidden = false; }
function restoreWindow() { document.getElementById("noteModalOverlay").hidden = false; document.getElementById("minimizedBar").hidden = true; }
function toggleMaximize() { isMaximized = !isMaximized; document.getElementById("noteWindow").classList.toggle("is-maximized", isMaximized); document.getElementById("winMaximizeBtn").textContent = isMaximized ? "❐" : "□"; }

function closeNoteWindow() {
  if (noteDirty && document.getElementById("noteForm") && !document.getElementById("noteForm").hidden) {
    if (!confirm("You have unsaved changes. Close without saving?")) return;
  }
  destroyBlockEditors(); viewEditors.forEach((cm) => cm.getWrapperElement()?.remove()); viewEditors = [];
  document.getElementById("noteModalOverlay").hidden = true;
  document.getElementById("minimizedBar").hidden = true;
  currentNote = null; noteDirty = false;
  if (window.location.hash.startsWith("#note-")) {
    window.history.replaceState(null, "", folderHash(currentFolderId));
    renderDirectoryBar(); renderNotes();
  }
}

function openNoteWindowView(note, updateRouteHash = true) {
  currentNote = note; editingNoteId = note.id; noteDirty = false; showNoteOverlay();
  if (updateRouteHash) window.location.hash = noteHash(note.id);
  document.getElementById("noteViewMode").hidden = false; document.getElementById("noteForm").hidden = true;
  setWindowTitle(note.title);
  document.getElementById("windowTypeDot").className = `window-type-dot window-type-dot--${note.color}`;
  const meta = document.getElementById("viewMeta"); meta.innerHTML = "";
  if (note.folder_id) meta.appendChild(el("span", "badge note-folder-badge", escapeHtml(folderPathLabel(note.folder_id))));
  meta.appendChild(el("span", "badge", note.is_code ? "Code item" : "Text item"));
  meta.appendChild(el("span", "badge", `${noteBlocks(note).length} blocks`));
  document.getElementById("viewUpdated").textContent = note.updated_at ? `Updated ${relativeUpdated(note.updated_at)}` : "";
  const content = document.getElementById("noteViewContent"); content.innerHTML = "";
  viewEditors = [];
  noteBlocks(note).forEach((block) => {
    if (block.type === "code") {
      const codeWrap = el("div", "view-code-block");
      const bar = el("div", "view-code-toolbar");
      bar.appendChild(el("span", "view-code-language", LANG_LABELS[block.language] || block.language || "Code"));
      const copy = el("button", "view-copy-btn", "Copy"); copy.type = "button"; copy.addEventListener("click", async () => { await navigator.clipboard.writeText(block.content || ""); copy.textContent = "Copied"; setTimeout(() => copy.textContent = "Copy", 1200); });
      bar.appendChild(copy); codeWrap.appendChild(bar);
      const host = el("div", "view-code-host"); const textarea = document.createElement("textarea"); textarea.value = block.content || ""; host.appendChild(textarea); codeWrap.appendChild(host); content.appendChild(codeWrap);
      const cm = CodeMirror.fromTextArea(textarea, { mode: CM_MODE_BY_LANG[block.language] || "text/plain", theme: "dracula", lineNumbers: true, readOnly: true, lineWrapping: false, viewportMargin: Infinity });
      cm.setSize("100%", "auto"); viewEditors.push(cm);
    } else {
      const text = el("div", `view-text-block${block.content ? "" : " view-text-block--empty"}`, escapeHtml(block.content || ""));
      content.appendChild(text);
    }
  });
}

async function openNoteWindowEdit(note) {
  currentNote = note || null; editingNoteId = note?.id || null; noteDirty = false; showNoteOverlay();
  document.getElementById("noteViewMode").hidden = true; document.getElementById("noteForm").hidden = false;
  setWindowTitle(note?.title || "New note");
  document.getElementById("windowTypeDot").className = `window-type-dot window-type-dot--${note?.color || "blue"}`;
  document.getElementById("noteId").value = note?.id || "";
  document.getElementById("noteKind").value = note?.is_code ? "code" : "text";
  document.getElementById("noteTitle").value = note?.title || "";
  populateFolderSelect(note?.folder_id || (note ? null : currentFolderId));
  if (!note && currentFolderId === null) document.getElementById("noteFolderSelect").value = "";
  document.getElementById("notePinBtn").setAttribute("aria-pressed", String(!!note?.pinned));
  document.getElementById("notePinBtn").innerHTML = note?.pinned ? "★ <span>Pinned</span>" : "☆ <span>Pin</span>";
  selectedNoteColor = note?.color || "blue";
  buildColorPicker(document.getElementById("noteColorPicker"), selectedNoteColor, (c) => { selectedNoteColor = c; noteDirty = true; });
  editorBlocks = note ? parseNoteBlocks(note) : [makeBlock("text")];
  activeBlockId = editorBlocks[0]?.id || null;
  renderBlockEditor();
  requestAnimationFrame(() => document.getElementById("noteTitle").focus());
}

function openNoteWindowCreate(kind = "text") {
  openNoteWindowEdit(null);
  document.getElementById("noteKind").value = kind === "code" ? "code" : "text";
  editorBlocks = [makeBlock(kind === "code" ? "code" : "text")];
  activeBlockId = editorBlocks[0]?.id || null;
  renderBlockEditor();
  setWindowTitle(kind === "code" ? "New code item" : "New text note");
}

async function togglePin(note) {
  const updated = await api(`/api/notes/${note.id}/pin`, { method: "POST", body: JSON.stringify({ pinned: !note.pinned }) });
  const index = notes.findIndex((n) => n.id === note.id); if (index >= 0) notes[index] = updated;
  renderNotes(); updateCounts();
}

async function deleteNote(id) {
  if (!confirm("Delete this note?")) return;
  await api(`/api/notes/${id}`, { method: "DELETE" });
  if (currentNote?.id === id) closeNoteWindow();
  await loadAll();
}

function duplicateNote() {
  if (!currentNote) return;
  const clone = { ...currentNote, id: null, title: `${currentNote.title} (copy)`, pinned: 0 };
  openNoteWindowEdit(clone);
  editingNoteId = null;
}

function showToast(message, type = "success") {
  const existing = document.querySelector(".toast"); existing?.remove();
  const toast = el("div", `toast toast--${type}`, escapeHtml(message)); document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("toast--show"));
  setTimeout(() => { toast.classList.remove("toast--show"); setTimeout(() => toast.remove(), 180); }, 2200);
}

function resetSearch() {
  globalQuery = ""; document.getElementById("globalSearch").value = ""; renderTasks(); renderNotes();
}

// Event wiring

document.querySelectorAll(".workspace-tab").forEach((btn) => btn.addEventListener("click", () => setTab(btn.dataset.tab)));
document.querySelectorAll("[data-guide-action]").forEach((btn) => btn.addEventListener("click", () => {
  const action = btn.dataset.guideAction;
  if (action === "tasks") {
    closeAddMenu();
    setTab("tasks");
  } else if (action === "new-task") {
    closeAddMenu();
    setTab("tasks");
    openTaskModal(null);
  } else if (action === "add-menu") {
    closeAddMenu();
    setTab("notes");
    toggleAddMenu();
  } else if (action === "notes" || action === "new-note") {
    closeAddMenu();
    setTab("notes");
    setNoteFilter("text");
    openNoteWindowCreate("text");
  } else if (action === "new-code-note") {
    closeAddMenu();
    setTab("notes");
    setNoteFilter("code");
    openNoteWindowCreate("code");
  } else if (action === "folders") {
    closeAddMenu();
    setTab("notes");
    openDirectory();
  } else if (action === "images") {
    closeAddMenu();
    setTab("notes");
    setNoteFilter("image");
  } else if (action === "search") {
    closeAddMenu();
    setTab("tasks");
    const search = document.getElementById("globalSearch");
    search.focus();
    search.select();
  }
}));
document.getElementById("globalSearch").addEventListener("input", (e) => { globalQuery = e.target.value; renderTasks(); renderNotes(); });
document.getElementById("taskPriorityFilter").addEventListener("change", (e) => { taskPriorityFilter = e.target.value; renderTasks(); });
document.getElementById("taskSort").addEventListener("change", (e) => { taskSort = e.target.value; renderTasks(); });
document.querySelectorAll("[data-task-filter]").forEach((btn) => btn.addEventListener("click", () => {
  taskFilter = btn.dataset.taskFilter; document.querySelectorAll("[data-task-filter]").forEach((b) => b.classList.toggle("filter-chip--active", b === btn)); renderTasks();
}));
document.getElementById("noteFolderFilter").addEventListener("change", (e) => { noteFolderFilter = e.target.value; renderNotes(); });
document.getElementById("noteSort").addEventListener("change", (e) => { noteSort = e.target.value; renderNotes(); });
document.querySelectorAll("[data-note-filter]").forEach((btn) => btn.addEventListener("click", () => setNoteFilter(btn.dataset.noteFilter)));
document.getElementById("clearCompletedBtn").addEventListener("click", clearCompleted);

function closeAddMenu() {
  const menu = document.getElementById("addMenu");
  const button = document.getElementById("workspaceAddBtn");
  menu.hidden = true;
  button.setAttribute("aria-expanded", "false");
}

function toggleAddMenu() {
  const menu = document.getElementById("addMenu");
  const button = document.getElementById("workspaceAddBtn");
  const willOpen = menu.hidden;
  if (willOpen) {
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
  } else {
    closeAddMenu();
  }
}

document.getElementById("workspaceAddBtn").addEventListener("click", (e) => { e.stopPropagation(); toggleAddMenu(); });
document.querySelectorAll("[data-add]").forEach((btn) => btn.addEventListener("click", () => {
  closeAddMenu();
  if (btn.dataset.add === "task") openTaskModal(null);
  else if (btn.dataset.add === "folder") createFolder(currentFolderId);
  else if (btn.dataset.add === "image") { setTab("notes"); setNoteFilter("image"); document.getElementById("imageUploadInput").click(); }
  else if (btn.dataset.add === "code") { setTab("notes"); setNoteFilter("code"); openNoteWindowCreate("code"); }
  else { setTab("notes"); setNoteFilter("text"); openNoteWindowCreate("text"); }
}));

document.getElementById("taskCancelBtn").addEventListener("click", closeTaskModal);
document.getElementById("taskCloseBtn").addEventListener("click", closeTaskModal);
document.getElementById("taskModalOverlay").addEventListener("click", (e) => { if (e.target.id === "taskModalOverlay") closeTaskModal(); });
document.getElementById("taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (form.dataset.saving === "true") return;

  const submitBtn = e.submitter || form.querySelector('button[type="submit"]');
  const isEdit = editingTaskId !== null;
  const payload = {
    title: document.getElementById("taskTitle").value.trim(),
    details: document.getElementById("taskDetails").value.trim(),
    priority: document.getElementById("taskPriority").value,
    due_date: document.getElementById("taskDueDate").value || null,
    color: selectedTaskColor,
  };

  if (!payload.title) {
    document.getElementById("taskTitle").focus();
    showToast("Task title is required", "error");
    return;
  }

  form.dataset.saving = "true";
  if (submitBtn) { submitBtn.disabled = true; submitBtn.dataset.originalText = submitBtn.textContent; submitBtn.textContent = "Saving…"; }
  try {
    const saved = isEdit
      ? await api(`/api/tasks/${editingTaskId}`, { method: "PATCH", body: JSON.stringify(payload) })
      : await api("/api/tasks", { method: "POST", body: JSON.stringify(payload) });

    if (!saved?.id) throw new Error("The task could not be confirmed as saved.");
    closeTaskModal();
    await loadAll();
    showToast(isEdit ? "Task saved" : "Task created");
  } catch (err) {
    console.error("Task save failed:", err);
    showToast(err.message || "Could not save task", "error");
  } finally {
    form.dataset.saving = "false";
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = submitBtn.dataset.originalText || "Save task"; }
  }
});

document.getElementById("noteFolderSelect").addEventListener("change", (e) => { noteDirty = true; });
document.getElementById("noteNewFolderBtn").addEventListener("click", async () => {
  const selected = document.getElementById("noteFolderSelect").value;
  await createFolder(selected ? Number(selected) : null, { selectInEditor: true });
});
document.getElementById("notePinBtn").addEventListener("click", () => {
  const btn = document.getElementById("notePinBtn"); const pinned = btn.getAttribute("aria-pressed") === "true"; btn.setAttribute("aria-pressed", String(!pinned)); btn.innerHTML = !pinned ? "★ <span>Pinned</span>" : "☆ <span>Pin</span>"; noteDirty = true;
});
document.getElementById("noteTitle").addEventListener("input", (e) => { setWindowTitle(e.target.value || "New note"); noteDirty = true; });
document.getElementById("noteForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (form.dataset.saving === "true") return;

  syncEditorsToBlocks();
  const title = document.getElementById("noteTitle").value.trim() || "Untitled";
  const folderSelect = document.getElementById("noteFolderSelect");
  const folderId = folderSelect.value ? Number(folderSelect.value) : null;
  const codeBlocks = editorBlocks.filter((b) => b.type === "code");
  const pinBtn = document.getElementById("notePinBtn");
  const pinned = pinBtn.getAttribute("aria-pressed") === "true";
  const payload = {
    title,
    content: serializeBlocks(),
    is_code: document.getElementById("noteKind").value === "code",
    language: codeBlocks[0]?.language || "plaintext",
    width: codeBlocks[0]?.width || 640,
    height: codeBlocks[0]?.height || 220,
    color: selectedNoteColor,
    folder_id: folderId,
    pinned,
  };
  const isEdit = editingNoteId !== null;
  const submitBtn = e.submitter || form.querySelector('button[type="submit"]');

  form.dataset.saving = "true";
  if (submitBtn) { submitBtn.disabled = true; submitBtn.dataset.originalText = submitBtn.textContent; submitBtn.textContent = "Saving…"; }
  try {
    const saved = isEdit
      ? await api(`/api/notes/${editingNoteId}`, { method: "PATCH", body: JSON.stringify(payload) })
      : await api("/api/notes", { method: "POST", body: JSON.stringify(payload) });

    if (!saved?.id) throw new Error("The note could not be confirmed as saved.");
    noteDirty = false;
    closeNoteWindow();
    await loadAll();
    showToast(isEdit ? "Note saved" : "Note created");
  } catch (err) {
    console.error("Note save failed:", err);
    showToast(err.message || "Could not save note", "error");
  } finally {
    form.dataset.saving = "false";
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = submitBtn.dataset.originalText || "Save note"; }
  }
});
document.getElementById("noteEditBtn").addEventListener("click", async () => { if (currentNote) await openNoteWindowEdit(currentNote); });
document.getElementById("noteDeleteBtnView").addEventListener("click", () => currentNote && deleteNote(currentNote.id));
document.getElementById("noteDuplicateBtn").addEventListener("click", duplicateNote);
document.getElementById("noteCancelBtn").addEventListener("click", closeNoteWindow);
document.getElementById("winCloseBtn").addEventListener("click", closeNoteWindow);
document.getElementById("winMinimizeBtn").addEventListener("click", minimizeWindow);
document.getElementById("winMaximizeBtn").addEventListener("click", toggleMaximize);
document.getElementById("restoreBtn").addEventListener("click", restoreWindow);
document.getElementById("noteModalOverlay").addEventListener("click", (e) => { if (e.target.id === "noteModalOverlay") closeNoteWindow(); });
document.getElementById("directoryBtn").addEventListener("click", openDirectory);
document.getElementById("directoryCloseBtn").addEventListener("click", closeDirectory);
document.getElementById("directoryNewRootBtn").addEventListener("click", () => createFolder(null));
document.getElementById("directoryOverlay").addEventListener("click", (e) => { if (e.target.id === "directoryOverlay") closeDirectory(); });
window.addEventListener("hashchange", handleHashRoute);

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); const search = document.getElementById("globalSearch"); search.focus(); search.select(); }
  if (mod && e.key.toLowerCase() === "n") { e.preventDefault(); toggleAddMenu(); }
  if (mod && e.key.toLowerCase() === "s" && !document.getElementById("noteForm").hidden) { e.preventDefault(); document.getElementById("noteForm").requestSubmit(); }
  if (e.key === "Escape") closeAddMenu();
});

document.addEventListener("click", (e) => {
  const menu = document.getElementById("addMenu");
  const trigger = document.getElementById("workspaceAddBtn");
  if (!menu.hidden && !menu.contains(e.target) && e.target !== trigger) closeAddMenu();
});

// Image files are managed from the Notes section and opened only on selection.
document.getElementById("imageUploadInput").addEventListener("change", (event) => uploadImages(event.target.files));
document.getElementById("imageLayout").addEventListener("change", (event) => {
  document.getElementById("notesBoard").style.setProperty("--image-columns", event.target.value);
});
document.getElementById("imageViewerClose").addEventListener("click", closeImageViewer);
document.getElementById("imageViewerDelete").addEventListener("click", deleteCurrentImage);
document.getElementById("imageViewerOverlay").addEventListener("click", (event) => { if (event.target.id === "imageViewerOverlay") closeImageViewer(); });

document.querySelectorAll("[data-image-guide-tab]").forEach((button) => button.addEventListener("click", () => {
  const showHow = button.dataset.imageGuideTab === "how";
  document.querySelectorAll("[data-image-guide-tab]").forEach((tab) => {
    const active = tab === button;
    tab.classList.toggle("guide-image-tab--active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  document.getElementById("imageGuideOverview").hidden = showHow;
  document.getElementById("imageGuideHow").hidden = !showHow;
}));

function applyTheme(theme) {
  const chosen = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = chosen;
  const button = document.getElementById("themeToggle");
  button.textContent = chosen === "dark" ? "☀ Light" : "☾ Dark";
  button.setAttribute("aria-label", chosen === "dark" ? "Switch to light theme" : "Switch to dark theme");
  button.title = chosen === "dark" ? "Switch to light theme" : "Switch to dark theme";
}
const storedTheme = (() => { try { return localStorage.getItem("note-nest-theme") || "light"; } catch (_) { return "light"; } })();
applyTheme(storedTheme);
document.getElementById("themeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem("note-nest-theme", next); } catch (_) {}
});

const dataToolsOverlay = document.getElementById("dataToolsOverlay");
document.getElementById("dataToolsBtn").addEventListener("click", () => { dataToolsOverlay.hidden = false; });
document.getElementById("dataToolsClose").addEventListener("click", () => { dataToolsOverlay.hidden = true; });
dataToolsOverlay.addEventListener("click", (event) => { if (event.target === dataToolsOverlay) dataToolsOverlay.hidden = true; });
document.getElementById("exportJsonBtn").addEventListener("click", async () => {
  try {
    const backup = await api("/api/backup");
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `note-nest-backup-${todayIso()}.json`;
    document.body.appendChild(link); link.click(); link.remove();
    URL.revokeObjectURL(link.href);
    showToast("JSON backup exported");
  } catch (error) { showToast(error.message || "Export failed", "error"); }
});
document.getElementById("restoreJsonBtn").addEventListener("click", () => document.getElementById("restoreJsonInput").click());
document.getElementById("restoreJsonInput").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const noteCount = (parsed.notes || []).length;
    const codeCount = (parsed.codes || []).length;
    const taskCount = (parsed.tasks || []).length;
    const folderCount = (parsed.folders || []).length;
    const detail = `${noteCount} notes, ${codeCount} code snippets, ${taskCount} tasks, and ${folderCount} folders`;
    if (!confirm(`Restore ${file.name}?

This will replace ${detail}. Saved images will remain unchanged.`)) return;
    await api("/api/restore", { method: "POST", body: JSON.stringify(parsed) });
    currentFolderId = null;
    await loadAll();
    dataToolsOverlay.hidden = true;
    showToast("Workspace restored from JSON");
  } catch (error) {
    showToast(error.message || "Could not restore this JSON file", "error");
  } finally { event.target.value = ""; }
});
document.getElementById("clearAllBtn").addEventListener("click", async () => {
  if (!confirm("Clear ALL tasks, notes, code snippets, folders, and saved images? This cannot be undone. Export a JSON backup first if you need one.")) return;
  try {
    await api("/api/clear-all", { method: "POST", body: "{}" });
    currentFolderId = null;
    closeImageViewer();
    await loadAll();
    dataToolsOverlay.hidden = true;
    showToast("All workspace data cleared");
  } catch (error) { showToast(error.message || "Could not clear workspace", "error"); }
});

setTab(activeTab);
loadAll().then(() => handleHashRoute());
