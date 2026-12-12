const STORAGE_KEY = "planner_app_v1";
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const isoNow = () => new Date().toISOString();
const uid = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const defaultState = () => ({ version: 1, targets: [], dailyActivities: [], dreams: [], reminders: [], history: [], agentMessages: [] });
function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (raw && raw.version === 1 && Array.isArray(raw.targets) && Array.isArray(raw.dailyActivities)) {
      return { ...defaultState(), ...raw, dreams: Array.isArray(raw.dreams) ? raw.dreams : [], reminders: Array.isArray(raw.reminders) ? raw.reminders : [], history: Array.isArray(raw.history) ? raw.history : [], agentMessages: Array.isArray(raw.agentMessages) ? raw.agentMessages : [] };
    }
  } catch { /* Start with a clean state if stored data is malformed. */ }
  return defaultState();
}
let state = loadState();
let activeFilter = "all";
let statusFilter = "all";
let periodFilter = null;
let activeView = "daily";
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let toastTimer;
const $ = selector => document.querySelector(selector);

function saveState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
function logHistory(action, fields = {}) {
  state.history.push({ id: uid(), timestamp: isoNow(), action, targetId: fields.targetId ?? null,
    targetTitle: fields.targetTitle ?? "", reason: fields.reason ?? null, details: fields.details ?? null });
  saveState();
}
function toast(message) {
  const el = $("#toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}
const agent = new PlannerAgent({ getState: () => state, saveState, logHistory, onRender: render, onNotify: (title, body) => {
  toast(`${title}: ${body}`);
  if (title === "A target needs your attention") setAssistantOpen(true);
} });

function formatDate(value, opts = { month: "short", day: "numeric", year: "numeric" }) {
  if (!value) return "—";
  const d = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(d.valueOf()) ? escapeHTML(value) : d.toLocaleDateString(undefined, opts);
}
function formatTime(value) { const d = new Date(value); return Number.isNaN(d.valueOf()) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
function renderMetrics() {
  const targets = state.targets;
  const reached = targets.filter(t => t.status === "achieved").length;
  const missed = targets.filter(t => t.status === "missed").length;
  const open = targets.filter(t => t.status === "open").length;
  const rate = targets.length ? Math.round(reached / targets.length * 100) : 0;
  const cards = [["Total targets", targets.length, "created so far", "◎"], ["Came true", reached, "targets achieved", "✓"], ["Missed", missed, "lessons learned", "↗"], ["Completion rate", `${rate}%`, `${open} currently in progress`, "%"]];
  $("#metric-grid").innerHTML = cards.map(c => `<article class="metric-card"><div class="metric-top"><span class="metric-label">${c[0]}</span><span class="metric-icon">${c[3]}</span></div><div class="metric-value">${c[1]}</div><div class="metric-foot">${c[2]}</div></article>`).join("");
}
function renderQuickStats() {
  const targets = state.targets;
  const achieved = targets.filter(t => t.status === "achieved").length;
  const open = targets.filter(t => t.status === "open").length;
  const rate = targets.length ? Math.round(achieved / targets.length * 100) : 0;
  const items = [["Targets", targets.length], ["Reached", achieved], ["In progress", open], ["Completion", `${rate}%`]];
  $("#quick-stats").innerHTML = items.map(([label, value]) => `<div class="quick-stat"><span>${label}</span><strong>${value}</strong></div>`).join("");
}
function renderActivities() {
  const list = $("#activities-list");
  $("#activity-count").textContent = state.dailyActivities.filter(a => !a.done).length;
  if (!state.dailyActivities.length) { list.innerHTML = '<div class="empty-state">Your list is clear. Add one small win to get started.</div>'; return; }
  list.innerHTML = state.dailyActivities.slice().sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || ""))).map(a => `<div class="activity-row ${a.done ? "done" : ""}"><button class="check-button" data-activity-toggle="${escapeHTML(a.id)}" aria-label="${a.done ? "Mark incomplete" : "Mark complete"}">${a.done ? "✓" : ""}</button><span class="activity-title">${escapeHTML(a.title)}<small class="activity-deadline ${!a.done && a.dueDate < today() ? "late" : ""}">Due ${formatDate(a.dueDate || a.addedDate)}</small></span><button class="delete-activity" data-activity-delete="${escapeHTML(a.id)}" aria-label="Remove activity">×</button></div>`).join("");
}
function renderTargets() {
  const filtered = state.targets.filter(t => (activeFilter === "all" || t.scope === activeFilter) && (statusFilter === "all" || t.status === statusFilter) && (!periodFilter || (periodFilter.mode === "year" ? String(t.dueDate || "").startsWith(String(periodFilter.year)) : String(t.dueDate || "").startsWith(`${periodFilter.year}-${String(periodFilter.month).padStart(2, "0")}`)))).slice().sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || String(a.dueDate).localeCompare(String(b.dueDate)));
  $("#period-filter-label").textContent = periodFilter ? `Showing ${periodFilter.mode === "year" ? periodFilter.year : `${monthName(periodFilter.month - 1)} ${periodFilter.year}`}` : "";
  $("#targets-list").innerHTML = filtered.length ? filtered.map(t => {
    const statusText = t.status === "achieved" ? `Reached ${formatDate(t.reachedDate)}` : t.status === "missed" ? `Missed · ${escapeHTML(t.missedReason || "Reason recorded")}` : `Due ${formatDate(t.dueDate)}`;
    return `<article class="target-row ${escapeHTML(t.status)}"><div><div class="target-title-line"><span class="status-dot"></span><span class="target-name">${escapeHTML(t.title)}</span><span class="horizon-tag">${escapeHTML(t.scope)}</span></div><div class="target-meta">${statusText} <span>· Added ${formatDate(t.addedDate)}</span></div></div><div class="target-actions">${t.status === "open" ? `<button class="small-action" data-reach="${escapeHTML(t.id)}">Mark reached</button><button class="small-action" data-miss="${escapeHTML(t.id)}">Didn't make it</button>` : ""}<button class="small-action delete" data-delete-target="${escapeHTML(t.id)}" aria-label="Delete target">Delete</button></div></article>`;
  }).join("") : `<div class="empty-state">${activeFilter === "all" ? "No targets yet. Add one you care about." : `No ${activeFilter} targets.`}</div>`;
}
function showView(view, scope = "all") {
  activeView = view;
  document.querySelectorAll(".app-page").forEach(page => { page.hidden = page.id !== `page-${view}`; });
  document.querySelectorAll(".nav [data-view]").forEach(link => {
    link.classList.toggle("active", link.dataset.view === view && (view !== "targets" || link.dataset.scope === scope));
  });
  const browsingLongTerm = view === "targets" && scope !== "daily";
  $("#longterm-subnav").hidden = !browsingLongTerm && $("#longterm-toggle").getAttribute("aria-expanded") !== "true";
  $("#longterm-toggle").setAttribute("aria-expanded", String(!$("#longterm-subnav").hidden));
  $("#longterm-toggle").classList.toggle("active", browsingLongTerm);
  const names = { daily: "Daily activities", targets: "Targets", dreams: "Future goals", accountability: "Accountability", statistics: "Statistics" };
  $("#page-breadcrumb").textContent = periodFilter && view === "targets"
    ? (periodFilter.mode === "year" ? `TARGETS · ${periodFilter.year}` : `TARGETS · ${monthName(periodFilter.month - 1)} ${periodFilter.year}`).toUpperCase()
    : (view === "targets" ? `${scope} targets` : names[view]).toUpperCase();
  if (view === "targets") {
    activeFilter = scope;
    $("#targets-page-title").textContent = periodFilter
      ? (periodFilter.mode === "year" ? `Targets for ${periodFilter.year}` : `Targets for ${monthName(periodFilter.month - 1)} ${periodFilter.year}`)
      : `${scope[0].toUpperCase()}${scope.slice(1)} targets`;
    $("#target-scope-label").textContent = periodFilter ? "BROWSE BY DEADLINE" : `${scope.toUpperCase()} PLAN`;
    $("#target-scope").value = ["daily", "weekly", "monthly", "yearly"].includes(scope) ? scope : "weekly";
    $("#target-status-filter").value = statusFilter = "all";
    renderTargets();
  }
  window.scrollTo(0, 0);
}
function monthName(monthIndex, year) { return new Date(year || 2020, monthIndex, 1).toLocaleDateString(undefined, { month: "long" }); }
function renderCalendar() {
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  $("#calendar-month-label").textContent = `${monthName(month)} ${year}`;
  const firstDay = new Date(year, month, 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<span class="calendar-cell empty"></span>');
  for (let day = 1; day <= days; day++) {
    const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const targets = state.targets.filter(t => t.dueDate === date);
    const activities = state.dailyActivities.filter(a => a.dueDate === date);
    const hasItems = targets.length + activities.length > 0;
    cells.push(`<button class="calendar-cell ${date === today() ? "today" : ""} ${hasItems ? "has-deadline" : ""}" data-calendar-date="${date}" aria-label="${formatDate(date)}${hasItems ? `, ${targets.length + activities.length} deadline(s)` : ""}"><span>${day}</span>${hasItems ? `<span class="calendar-check">✓</span>` : ""}</button>`);
  }
  $("#calendar-grid").innerHTML = cells.join("");
}
function renderDreams() {
  $("#dreams-list").innerHTML = state.dreams.length ? state.dreams.map(d => `<article class="dream-item"><div><strong>${escapeHTML(d.title)}</strong>${d.detail ? `<p>${escapeHTML(d.detail)}</p>` : ""}</div><button class="delete-activity" data-delete-dream="${escapeHTML(d.id)}" aria-label="Remove dream">×</button></article>`).join("") : '<div class="empty-state">Your future starts with a sentence here.</div>';
  const select = $("#target-dream");
  if (select) select.innerHTML = '<option value="">No linked dream</option>' + state.dreams.map(d => `<option value="${escapeHTML(d.id)}">${escapeHTML(d.title)}</option>`).join("");
}
function renderDeadlineAlerts() {
  const upcoming = (state.reminders || []).filter(r => r.dueDate >= today()).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const box = $("#deadline-alerts");
  box.hidden = !upcoming.length;
  if (upcoming.length) box.innerHTML = `<strong>Coming up</strong><div>${upcoming.slice(-5).map(r => `<span>${escapeHTML(r.title)} · ${formatDate(r.dueDate)}</span>`).join("")}</div>`;
}
function openDeadlineDetails(date) {
  const targets = state.targets.filter(t => t.dueDate === date);
  const activities = state.dailyActivities.filter(a => a.dueDate === date);
  $("#deadline-modal-title").textContent = formatDate(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const entries = [
    ...targets.map(t => `<article class="deadline-detail"><span class="horizon-tag">${escapeHTML(t.scope)} target</span><strong>${escapeHTML(t.title)}</strong><small>Added ${formatDate(t.addedDate)} · Deadline ${formatDate(t.dueDate)}</small></article>`),
    ...activities.map(a => `<article class="deadline-detail"><span class="horizon-tag">daily activity</span><strong>${escapeHTML(a.title)}</strong><small>Added ${formatDate(a.addedDate)} · Deadline ${formatDate(a.dueDate)}</small></article>`)
  ];
  $("#deadline-modal-content").innerHTML = entries.length ? entries.join("") : '<div class="empty-state">No deadlines on this day.</div>';
  $("#deadline-modal").hidden = false;
}
function renderStats() {
  const scopes = ["daily", "weekly", "monthly", "yearly"];
  $("#stats-breakdown").innerHTML = scopes.map(scope => {
    const list = state.targets.filter(t => t.scope === scope);
    const reached = list.filter(t => t.status === "achieved").length;
    return `<div class="horizon-stat"><span>${scope}</span><strong>${reached}/${list.length}</strong><small>achieved</small></div>`;
  }).join("");
  const reasons = state.history.filter(h => ["MISSED_TARGET", "DELETED_TARGET"].includes(h.action) && h.reason);
  $("#reason-list").innerHTML = reasons.length ? reasons.slice().reverse().slice(0, 5).map(h => `<div class="reason-entry"><span>${h.action === "MISSED_TARGET" ? "Missed" : "Deleted"}: “${escapeHTML(h.targetTitle)}” — ${escapeHTML(h.reason)}</span><span>${formatDate(h.timestamp, { month: "short", day: "numeric" })}</span></div>`).join("") : '<div class="empty-state">Your reflections will show up here.</div>';
}
function renderAgent() {
  const box = $("#agent-messages");
  box.innerHTML = state.agentMessages.slice(-18).map(m => `<div class="agent-message ${m.role === "user" ? "user" : ""}">${escapeHTML(m.text)}<time>${formatTime(m.timestamp)}</time></div>`).join("");
  box.scrollTop = box.scrollHeight;
  const prompt = agent.pendingPrompt;
  const promptEl = $("#reason-prompt");
  promptEl.hidden = !prompt;
  if (prompt) promptEl.innerHTML = `<p>${escapeHTML(prompt.question)} <strong>A reason is required to continue.</strong></p><textarea id="reason-input" maxlength="1000" placeholder="Write your reason…" aria-label="Reason" required></textarea><div class="prompt-actions"><button class="prompt-cancel" id="cancel-reason">Cancel</button><button class="prompt-submit" id="submit-reason">Save reason</button></div>`;
}
function renderHistory() {
  const list = state.history.slice().reverse().slice(0, 7);
  $("#history-list").innerHTML = list.length ? list.map(h => `<div class="history-item"><span class="history-icon">${h.action === "REACHED_TARGET" ? "✓" : h.action === "MISSED_TARGET" ? "↗" : h.action === "DELETED_TARGET" ? "×" : "·"}</span><div class="history-text">${escapeHTML(h.details || `${h.action.replaceAll("_", " ").toLowerCase()}${h.targetTitle ? ` · ${h.targetTitle}` : ""}${h.reason ? ` — ${h.reason}` : ""}`)}<span class="history-time">${formatTime(h.timestamp)}</span></div></div>`).join("") : '<div class="empty-state">Your journey starts with one small step.</div>';
}
function render() {
  renderMetrics(); renderQuickStats(); renderActivities(); renderTargets(); renderStats(); renderAgent(); renderHistory(); renderCalendar(); renderDreams(); renderDeadlineAlerts();
  saveState();
}
function setAssistantOpen(open) {
  $("#assistant-panel").hidden = !open;
  $("#assistant-toggle").setAttribute("aria-expanded", String(open));
  $("#assistant-toggle").setAttribute("aria-label", open ? "Close planner assistant" : "Open planner assistant");
  if (open) $("#agent-input").focus();
}

function addTarget(event) {
  event.preventDefault();
  const title = $("#target-title").value.trim();
  const scope = $("#target-scope").value;
  const dueDate = $("#target-due").value;
  const dreamId = $("#target-dream").value || null;
  if (!title || !dueDate) return;
  if (dueDate < today()) { toast("Choose today or a future due date."); return; }
  const target = { id: uid(), title, scope, status: "open", addedDate: isoNow(), reachedDate: null, dueDate, dreamId, missedReason: null, closedDate: null };
  state.targets.push(target);
  logHistory("ADDED_TARGET", { targetId: target.id, targetTitle: target.title });
  $("#target-form").reset(); $("#target-due").value = today(); $("#target-form-wrap").hidden = true;
  render(); toast("Target added to your list."); agent.checkDeadlineReminders();
}

$("#activity-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("#activity-title"); const title = input.value.trim(); if (!title) return;
  const dueDate = $("#activity-due").value || today();
  const item = { id: uid(), title, done: false, addedDate: isoNow(), dueDate };
  state.dailyActivities.push(item);
  logHistory("DAILY_ACTIVITY_ADDED", { targetId: item.id, targetTitle: title });
  input.value = ""; $("#activity-due").value = today(); render(); agent.checkDeadlineReminders();
});
$("#activities-list").addEventListener("click", event => {
  const toggle = event.target.closest("[data-activity-toggle]");
  const del = event.target.closest("[data-activity-delete]");
  if (toggle) {
    const item = state.dailyActivities.find(a => a.id === toggle.dataset.activityToggle); if (!item) return;
    item.done = !item.done; item.doneDate = item.done ? isoNow() : null;
    logHistory("DAILY_ACTIVITY_UPDATED", { targetId: item.id, targetTitle: item.title, details: item.done ? "Activity completed" : "Activity reopened" }); render();
  } else if (del) {
    const index = state.dailyActivities.findIndex(a => a.id === del.dataset.activityDelete); if (index < 0) return;
    const [item] = state.dailyActivities.splice(index, 1); logHistory("DAILY_ACTIVITY_DELETED", { targetId: item.id, targetTitle: item.title }); render();
  }
});
$("#target-form").addEventListener("submit", addTarget);
$("#show-target-form").addEventListener("click", () => { $("#target-form-wrap").hidden = false; $("#target-due").value = today(); $("#target-scope").value = ["daily", "weekly", "monthly", "yearly"].includes(activeFilter) ? activeFilter : "weekly"; $("#target-title").focus(); });
$("#cancel-target").addEventListener("click", () => { $("#target-form-wrap").hidden = true; });
$("#target-status-filter").addEventListener("change", e => { statusFilter = e.target.value; renderTargets(); });
$("#targets-list").addEventListener("click", e => {
  const reach = e.target.closest("[data-reach]");
  const miss = e.target.closest("[data-miss]");
  const del = e.target.closest("[data-delete-target]");
  if (reach) {
    const t = state.targets.find(x => x.id === reach.dataset.reach); if (!t || t.status !== "open") return;
    t.status = "achieved"; t.reachedDate = isoNow();
    logHistory("REACHED_TARGET", { targetId: t.id, targetTitle: t.title }); render(); toast("Target reached. Take a moment to celebrate.");
  } else if (miss) agent.requestMissedWithReason(miss.dataset.miss);
  else if (del) agent.requestDeleteWithReason(del.dataset.deleteTarget);
});
$("#reason-prompt").addEventListener("click", e => {
  if (e.target.id === "cancel-reason") agent.cancelPrompt();
  if (e.target.id === "submit-reason") {
    const input = $("#reason-input");
    if (!input.value.trim()) { input.setCustomValidity("Please enter a reason before continuing."); input.reportValidity(); return; }
    agent.submitReason(input.value);
  }
});
$("#reason-prompt").addEventListener("input", e => { if (e.target.id === "reason-input") e.target.setCustomValidity(""); });
$("#agent-form").addEventListener("submit", e => { e.preventDefault(); const input = $("#agent-input"); const text = input.value.trim(); if (!text) return; input.value = ""; agent.handleUserMessage(text); });
document.querySelectorAll("[data-agent]").forEach(b => b.addEventListener("click", () => agent.handleUserMessage(b.dataset.agent)));
document.querySelectorAll(".nav [data-view]").forEach(link => link.addEventListener("click", event => {
  event.preventDefault();
  periodFilter = null;
  showView(link.dataset.view, link.dataset.scope || "all");
}));
$("[data-open-statistics]").addEventListener("click", event => { event.preventDefault(); periodFilter = null; showView("statistics"); });
$("#longterm-toggle").addEventListener("click", () => {
  const open = $("#longterm-subnav").hidden;
  $("#longterm-subnav").hidden = !open;
  $("#longterm-toggle").setAttribute("aria-expanded", String(open));
});
$("#assistant-toggle").addEventListener("click", () => setAssistantOpen($("#assistant-panel").hidden));
$("#assistant-close").addEventListener("click", () => setAssistantOpen(false));
$("#dream-form").addEventListener("submit", e => {
  e.preventDefault();
  const title = $("#dream-title").value.trim();
  if (!title) return;
  const dream = { id: uid(), title, detail: $("#dream-detail").value.trim(), addedDate: isoNow() };
  state.dreams.push(dream);
  logHistory("DREAM_ADDED", { targetId: dream.id, targetTitle: title, details: `Future goal saved: ${title}` });
  e.target.reset(); render(); toast("Your future goal is saved.");
});
$("#dreams-list").addEventListener("click", e => {
  const button = e.target.closest("[data-delete-dream]");
  if (!button) return;
  const index = state.dreams.findIndex(d => d.id === button.dataset.deleteDream);
  if (index < 0) return;
  const [dream] = state.dreams.splice(index, 1);
  state.targets.forEach(t => { if (t.dreamId === dream.id) t.dreamId = null; });
  logHistory("DREAM_DELETED", { targetId: dream.id, targetTitle: dream.title }); render();
});
$("#calendar-grid").addEventListener("click", e => { const cell = e.target.closest("[data-calendar-date]"); if (cell) openDeadlineDetails(cell.dataset.calendarDate); });
$("#calendar-prev").addEventListener("click", () => { calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1); renderCalendar(); });
$("#calendar-next").addEventListener("click", () => { calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1); renderCalendar(); });
$("#close-deadline-modal").addEventListener("click", () => { $("#deadline-modal").hidden = true; });
$("#deadline-modal").addEventListener("click", e => { if (e.target.id === "deadline-modal") e.currentTarget.hidden = true; });
$("#browse-month-btn").addEventListener("click", () => {
  const year = Number($("#browse-year").value); const month = Number($("#browse-month").value);
  if (!year || year < 2000 || year > 2100) { toast("Choose a year between 2000 and 2100."); return; }
  periodFilter = { mode: "month", year, month }; statusFilter = "all"; showView("targets", "all");
});
$("#browse-year-btn").addEventListener("click", () => {
  const year = Number($("#browse-year").value);
  if (!year || year < 2000 || year > 2100) { toast("Choose a year between 2000 and 2100."); return; }
  periodFilter = { mode: "year", year }; statusFilter = "all"; showView("targets", "all");
});
$("#enable-notifications").addEventListener("click", async () => {
  if (!("Notification" in window)) { toast("This browser does not support notifications."); return; }
  try { const permission = await Notification.requestPermission(); toast(permission === "granted" ? "Browser deadline reminders enabled." : "Allow notifications in your browser settings to receive reminders."); }
  catch { toast("Browser notifications are unavailable here. In-app reminders will still appear."); }
});
$("#export-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ ...state, exportedAt: isoNow() }, null, 2)], { type: "application/json" });
  const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `daymark-backup-${today()}.json`; link.click(); URL.revokeObjectURL(link.href); toast("Backup downloaded.");
});
$("#import-file").addEventListener("change", async e => {
  const file = e.target.files?.[0]; if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (parsed.version !== 1 || !Array.isArray(parsed.targets) || !Array.isArray(parsed.dailyActivities) || !Array.isArray(parsed.history)) throw new Error("This file is not a supported Daymark backup.");
    state = { ...defaultState(), ...parsed, dreams: Array.isArray(parsed.dreams) ? parsed.dreams : [], reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [], agentMessages: Array.isArray(parsed.agentMessages) ? parsed.agentMessages : [] };
    saveState(); agent.cancelPrompt(); render(); toast("Backup imported.");
  } catch (error) { toast(error.message || "Could not read that backup file."); }
  e.target.value = "";
});

function renderDate() {
  const now = new Date();
  $("#today-label").textContent = now.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  $("#date-heading").textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("#date-subheading").textContent = now.toLocaleDateString(undefined, { year: "numeric" });
}
renderDate();
$("#target-due").value = today();
$("#activity-due").value = today();
$("#browse-year").value = new Date().getFullYear();
$("#browse-month").innerHTML = Array.from({ length: 12 }, (_, month) => `<option value="${month + 1}" ${month === new Date().getMonth() ? "selected" : ""}>${monthName(month)}</option>`).join("");
render();
showView("daily");
agent.checkDeadlineReminders();
agent.scanOverdueTargets();
setInterval(() => { renderDate(); agent.checkDeadlineReminders(); agent.scanOverdueTargets(); }, 60_000);
