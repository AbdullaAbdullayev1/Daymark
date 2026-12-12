const makeId = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Accountability flows live here so overdue and user-requested misses always
// pass through the same required-reason prompt before state is changed.
class PlannerAgent {
  constructor({ getState, saveState, logHistory, onRender, onNotify }) {
    this.getState = getState;
    this.saveState = saveState;
    this.logHistory = logHistory;
    this.onRender = onRender;
    this.onNotify = onNotify || (() => {});
    this.pendingPrompt = null;
  }

  nowISO() { return new Date().toISOString(); }
  todayDate() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  say(text) {
    const state = this.getState();
    state.agentMessages.push({ id: makeId(), role: "agent", timestamp: this.nowISO(), text });
    state.agentMessages = state.agentMessages.slice(-80);
    this.saveState();
    this.onRender();
  }

  async notifyUser(title, body) {
    this.say(`${title}: ${body}`);
    this.onNotify(title, body);
    if (!("Notification" in window)) return;
    try {
      if (Notification.permission === "default") await Notification.requestPermission();
      if (Notification.permission === "granted") new Notification(title, { body });
    } catch { /* Browser or permission policy may disable notifications. */ }
  }

  scanOverdueTargets() {
    if (this.pendingPrompt) return;
    const target = this.getState().targets.find(t => t.status === "open" && t.dueDate && t.dueDate < this.todayDate());
    if (!target) return;
    this.pendingPrompt = { action: "missed", targetId: target.id, title: target.title,
      question: `“${target.title}” was due ${target.dueDate}. Why did you not make this target happen?` };
    this.notifyUser("A target needs your attention", this.pendingPrompt.question);
    this.onRender();
  }

  checkDeadlineReminders() {
    const state = this.getState();
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, "0")}-${String(tomorrowDate.getDate()).padStart(2, "0")}`;
    const dueSoon = [
      ...state.targets.filter(t => t.status === "open" && t.dueDate === tomorrow).map(t => ({ id: t.id, type: "target", title: t.title, dueDate: t.dueDate })),
      ...state.dailyActivities.filter(a => !a.done && a.dueDate === tomorrow).map(a => ({ id: a.id, type: "activity", title: a.title, dueDate: a.dueDate }))
    ];
    const sent = new Set((state.reminders || []).map(r => r.key));
    const fresh = dueSoon.filter(item => !sent.has(`${item.type}:${item.id}:${item.dueDate}`));
    if (!fresh.length) return;
    state.reminders ||= [];
    for (const item of fresh) {
      const key = `${item.type}:${item.id}:${item.dueDate}`;
      state.reminders.push({ key, ...item, sentAt: this.nowISO() });
      this.logHistory("DEADLINE_REMINDER", { targetId: item.id, targetTitle: item.title, details: `${item.type} deadline tomorrow: ${item.dueDate}` });
    }
    const body = fresh.map(item => `“${item.title}” (${item.type})`).join(", ");
    this.say(`A gentle heads-up: ${fresh.length === 1 ? "one deadline is" : `${fresh.length} deadlines are`} tomorrow. ${body}`);
    this.onNotify("Deadline tomorrow", body);
    if ("Notification" in window && Notification.permission === "granted") {
      try { new Notification("Deadline tomorrow", { body }); } catch { /* Notifications may be blocked by the browser. */ }
    }
    this.onRender();
  }

  requestDeleteWithReason(targetId) {
    const target = this.getState().targets.find(t => t.id === targetId);
    if (!target) return;
    this.pendingPrompt = { action: "delete", targetId, title: target.title,
      question: `Why do you want to delete “${target.title}”?` };
    this.say(this.pendingPrompt.question);
  }

  requestMissedWithReason(targetId) {
    const target = this.getState().targets.find(t => t.id === targetId);
    if (!target) return;
    this.pendingPrompt = { action: "missed", targetId, title: target.title,
      question: `Why did you not make “${target.title}” happen?` };
    this.say(this.pendingPrompt.question);
  }

  submitReason(text) {
    if (!this.pendingPrompt) return false;
    const reason = (text || "").trim();
    if (!reason) return false;
    const prompt = this.pendingPrompt;
    const state = this.getState();
    const index = state.targets.findIndex(t => t.id === prompt.targetId);
    if (index < 0) { this.pendingPrompt = null; this.onRender(); return false; }
    if (prompt.action === "missed") {
      const target = state.targets[index];
      target.status = "missed";
      target.missedReason = reason;
      target.closedDate = this.nowISO();
      this.logHistory("MISSED_TARGET", { targetId: target.id, targetTitle: target.title, reason });
      this.pendingPrompt = null;
      this.saveState();
      const dream = (state.dreams || []).find(d => d.id === target.dreamId) || (state.dreams || [])[0];
      const encouragement = dream
        ? `You said you want to become “${dream.title}”. ${dream.detail ? `${dream.detail} ` : ""}You are doing this work so future you can enjoy that success. One missed target is a setback, not the end of that future. Take a breath, choose the next small step, and keep going.`
        : "You are working toward a future you can be proud of. One missed target is a setback, not the end of that future. Take a breath, choose the next small step, and keep going.";
      this.say(`Recorded your reflection for “${prompt.title}”. ${encouragement}`);
    } else {
      const [target] = state.targets.splice(index, 1);
      this.logHistory("DELETED_TARGET", { targetId: target.id, targetTitle: target.title, reason });
      this.pendingPrompt = null;
      this.saveState();
      this.say(`Deleted “${prompt.title}”. Your reason is saved in the history.`);
    }
    this.onRender();
    this.scanOverdueTargets();
    return true;
  }

  cancelPrompt() { this.pendingPrompt = null; this.onRender(); }

  generateDailyPlan() {
    const state = this.getState();
    const today = this.todayDate();
    const activities = state.dailyActivities.filter(a => !a.done);
    const due = state.targets.filter(t => t.status === "open" && t.dueDate === today);
    const future = state.targets.filter(t => t.status === "open" && t.dueDate > today).slice(0, 3);
    const lines = [`Your plan for ${today}:`, activities.length
      ? `• Activities to work through (${activities.length}): ${activities.map(a => a.title).join(", ")}`
      : "• No pending daily activities yet.", due.length
      ? `• Targets due today: ${due.map(t => `${t.title} (${t.scope})`).join(", ")}`
      : "• No targets are due today."];
    if (future.length) lines.push(`• Keep moving these forward: ${future.map(t => `${t.title} (${t.scope}, due ${t.dueDate})`).join("; ")}`);
    const summary = lines.join("\n");
    this.logHistory("AGENT_CHECKIN", { targetTitle: "Daily plan", reason: null, details: summary });
    this.say(summary);
    return summary;
  }

  deadlineSummary() {
    const state = this.getState();
    const today = this.todayDate();
    const items = [
      ...state.targets.filter(t => t.status === "open" && t.dueDate >= today).map(t => ({ title: t.title, type: `${t.scope} target`, dueDate: t.dueDate })),
      ...state.dailyActivities.filter(a => !a.done && a.dueDate >= today).map(a => ({ title: a.title, type: "daily activity", dueDate: a.dueDate }))
    ].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (!items.length) return "You have no upcoming open deadlines. Add a due date to an activity or target and I’ll keep it on your calendar.";
    return `Here are your next deadlines:\n${items.slice(0, 6).map(item => `• ${item.title} — ${item.type}, due ${item.dueDate}`).join("\n")}\nI’ll show a reminder one day before each deadline while the planner is open.`;
  }

  motivationMessage() {
    const state = this.getState();
    const dream = state.dreams?.[0];
    const nextTarget = state.targets.find(t => t.status === "open");
    if (dream) return `Remember the future you described: “${dream.title}”. ${dream.detail ? `${dream.detail} ` : ""}${nextTarget ? `Your next step is “${nextTarget.title}”. Make it small enough to start today.` : "Choose one small target that moves you toward it."}`;
    return nextTarget
      ? `You don’t have to solve everything today. Start with “${nextTarget.title}” and give it one focused step.`
      : "You’re allowed to begin small. Add one target that matters to you, then take the first step toward it.";
  }

  handleUserMessage(message) {
    const clean = (message || "").trim();
    if (!clean) return;
    const state = this.getState();
    state.agentMessages.push({ id: makeId(), role: "user", timestamp: this.nowISO(), text: clean });
    state.agentMessages = state.agentMessages.slice(-80);
    this.logHistory("AGENT_CHECKIN", { targetTitle: "Agent conversation", reason: clean });
    this.saveState();
    if (this.pendingPrompt) {
      if (!this.submitReason(clean)) this.say("Please enter a reason before I can close this target.");
      return;
    }
    const q = clean.toLowerCase();
    if (/motivat|stuck|discourag|hard|overwhelm|tired|encourage|why am i doing/.test(q)) this.say(this.motivationMessage());
    else if (/deadline|remind|coming up|due soon|what.s next/.test(q)) this.say(this.deadlineSummary());
    else if (/weekly|monthly|yearly/.test(q)) {
      const scope = /yearly/.test(q) ? "yearly" : /monthly/.test(q) ? "monthly" : "weekly";
      const targets = state.targets.filter(t => t.scope === scope && t.status === "open");
      this.say(targets.length ? `Your open ${scope} targets are:\n${targets.map(t => `• ${t.title} — due ${t.dueDate}`).join("\n")}` : `You don’t have any open ${scope} targets yet. Use the left panel to open ${scope} plans and add one.`);
    } else if (/dream|become|future|purpose/.test(q)) this.say(this.motivationMessage());
    else if (/plan|today|day/.test(q)) this.generateDailyPlan();
    else if (/overdue|miss|check/.test(q)) {
      this.scanOverdueTargets();
      if (!this.pendingPrompt) this.say("You’re all caught up. No open targets are past their due date.");
    } else if (/stat|report|progress/.test(q)) {
      const targets = state.targets;
      const reached = targets.filter(t => t.status === "achieved").length;
      const missed = targets.filter(t => t.status === "missed").length;
      const open = targets.filter(t => t.status === "open").length;
      this.say(`You have ${targets.length} targets: ${reached} achieved, ${missed} missed, and ${open} in progress.`);
    } else if (/help|how do i|where|what can you/.test(q)) {
      this.say("I can help plan your day, find upcoming deadlines, review target progress, and reconnect a missed target to your future goal. Use the left panel to switch between daily, weekly, monthly, and yearly views. Add your reason for working toward a goal under Future goals.");
    } else this.say('I can help with your planner, deadlines, target progress, and motivation. Try “plan my day”, “what deadlines are coming up?”, “show my stats”, or “I need motivation”.');
  }
}

// Expose the agent to app.js without ES modules, so the page also runs from file://.
globalThis.PlannerAgent = PlannerAgent;
