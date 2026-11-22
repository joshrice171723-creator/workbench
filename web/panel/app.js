"use strict";

let projectState;
const stateProfileApplied = () => projectState?.profile_applied;
const byId = id => document.getElementById(id);
const content = byId("content");
const dialog = byId("dialog");
const dialogContent = byId("dialog-content");
const titles = {
  live: ["Live run", "Start a task, answer questions, and follow its progress."],
  history: ["History", "Inspect recorded stages and check receipts for this project."],
  workflow: ["Design", "Configure stages, agent instructions, and audit return paths."],
  documents: ["Documents", "Add guidelines and configuration files to reuse across stages."],
  rules: ["Shared rules", "Set instructions and documents for every stage in this profile."]
};
const roleById = id => WorkbenchProfile.roles.find(role => role.id === id);
const routeLabels = {plan: "Return to plan", build: "Return to builder", stop: "Stop and report"};
let data = WorkbenchProfile.initial(window.presetDocuments);
let hasSavedProfile = false;
let view = "workflow";
let selected = "build";
let noticeTimer;
let fieldId = 0;
const callMcp = workbenchClient("mcp");
const settingsDrafts = new Map();
let selectedRun = "";
let historyTimer;

function notify(message) {
  const notice = byId("notice");
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 3800);
}

async function api(route, body) {
  const response = await fetch("api/" + route, body === undefined ? {cache: "no-store"} : {
    method: "POST", headers: {"Content-Type": "application/json", "X-CSRF-Token": projectState.csrf_token},
    body: JSON.stringify(body)
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || response.statusText);
  return value;
}

async function loadProject() {
  projectState = await api("state");
  byId("project-name").textContent = projectState.project.label;
  document.title = projectState.project.label + " · Workbench";
  const version = projectState.config?.engine?.version;
  const engine = byId("engine-version");
  engine.textContent = version ? "Engine " + version : "";
  engine.hidden = !version;
  if (!projectState.installed) {
    content.replaceChildren(button("Install Workbench", async () => {
      try { await api("setup", {action: "install"}); await loadProject(); }
      catch (error) { notify(error.message); }
    }, "button primary"));
    return;
  }
  data = WorkbenchProfile.validate(await api("profile"));
  hasSavedProfile = true;
  render();
}
const active = () => data.profiles[data.active];
const current = () => active().stages[selected];

function apply(change, redraw = true) {
  try {
    const next = structuredClone(data);
    change(next, next.profiles[next.active], next.profiles[next.active].stages[selected]);
    WorkbenchProfile.validate(next);
    byId("apply-profile").textContent = "Apply changes";
    data = next;
    hasSavedProfile = true;
    if (redraw) render();
    return true;
  } catch (error) {
    notify("Change could not be saved. " + error.message);
    return false;
  }
}

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function button(label, handler, style = "button") {
  const node = element("button", style, label);
  node.type = "button";
  node.addEventListener("click", handler);
  return node;
}

function heading(title, detail, action) {
  const text = element("div", "", element("h2", "", title));
  if (detail) text.append(element("p", "", detail));
  const head = element("div", "panel-head", text);
  if (action) head.append(action);
  return head;
}

function field(label, input) {
  input.id = "field-" + ++fieldId;
  const caption = element("label", "", label);
  caption.htmlFor = input.id;
  return element("div", "field", caption, input);
}

function control(type, value, onChange, options = {}) {
  const input = element(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") input.type = type;
  Object.assign(input, options);
  input.value = value;
  input.addEventListener("change", () => {
    if (!onChange(input.value)) input.value = value;
  });
  return input;
}

function select(value, choices, onChange) {
  const input = element("select");
  for (const [key, label] of choices) {
    const option = element("option", "", label);
    option.value = key;
    input.append(option);
  }
  input.value = value;
  input.addEventListener("change", () => {
    if (onChange(input.value)) value = input.value;
    else input.value = value;
  });
  return input;
}

function checkbox(label, checked, itemChanged) {
  const input = element("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => {
    if (!itemChanged(input.checked)) input.checked = checked;
  });
  return element("label", "check-option", input, label);
}

function showDialog(title, ...children) {
  byId("dialog-title").textContent = title;
  dialogContent.replaceChildren(...children);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function stageIcon(role) {
  const icon = element("span", "stage-icon " + role.kind.toLowerCase(), role.icon);
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

function canvas() {
  const item = active();
  const enabledAudits = WorkbenchProfile.audits.filter(role => item.stages[role.id].enabled).length;
  const list = element("ol", "stage-list");
  for (const role of WorkbenchProfile.roles) {
    const stage = item.stages[role.id];
    const card = button("", () => {
      selected = role.id;
      render();
      document.querySelector('[data-stage="' + role.id + '"]').focus();
    }, "stage-card" + (stage.enabled ? "" : " dim"));
    card.dataset.stage = role.id;
    card.setAttribute("aria-pressed", String(selected === role.id));
    const meta = stage.enabled ? stage.provider + (stage.model ? " · " + stage.model : "") : "Skipped in this profile";
    card.replaceChildren(stageIcon(role), element("span", "",
      element("span", "stage-name", role.name), element("span", "stage-meta", meta)));
    if (role.kind === "Audit" && stage.enabled) {
      const label = role.id === "planReview" ? routeLabels[stage.route] :
        [...new Set([routeLabels[stage.route], routeLabels[stage.requirementsRoute]])].join(" / ");
      card.append(element("span", "route", label));
    }
    list.append(element("li", "", card));
  }
  const inspect = button("Simulate run", preview);
  const details = enabledAudits + " active audit" + (enabledAudits === 1 ? "" : "s") + " · " + item.stages.buildReview.limit + " shared repair rounds";
  return element("section", "panel", heading(item.name, details, inspect),
    element("div", "stage-picker", field("Selected stage", select(selected, WorkbenchProfile.roles.map(role => [role.id, role.name]), value => {
      selected = value;
      render();
      content.querySelector(".stage-picker select").focus();
      return true;
    }))),
    element("div", "canvas", list),
    element("div", "panel-foot workflow-foot", "Baseline checks run before the first build."));
}

function editStage(key, value, redraw = false) {
  const saved = apply((_, profile, stage) => { stage[key] = value; }, false);
  if (saved && redraw) {
    const layout = content.querySelector(".layout");
    layout.firstElementChild.replaceWith(canvas());
  }
  if (saved) notify("Draft updated for " + active().name + ".");
  return saved;
}

function agentFields(stage) {
  const group = element("div", "form-grid");
  const provider = select(stage.provider, WorkbenchProfile.providers.map(name => [name, name]), value => {
    if (!apply((_, item, target) => { target.provider = value; target.model = ""; }, false)) return false;
    group.replaceWith(agentFields(current()));
    content.querySelector(".layout").firstElementChild.replaceWith(canvas());
    content.querySelector(".agent-provider").focus();
    notify("Provider selected for " + active().name + ".");
    return true;
  });
  provider.className = "agent-provider";
  const models = modelCatalog[stage.provider]?.models || [];
  const custom = "custom-entry";
  const mode = stage.model && !models.includes(stage.model) ? custom : stage.model;
  const manual = control("text", mode === custom ? stage.model : "", value => editStage("model", value, true), {maxLength: 120});
  const manualField = field("Custom model ID", manual);
  manualField.hidden = mode !== custom;
  const picker = select(mode, [["", stage.provider === "Codex" ? "Project model" : "Provider default"], ...models.map(id => [id, id]), [custom, "Custom"]], value => {
    if (value !== custom && !editStage("model", value, true)) return false;
    manualField.hidden = value !== custom;
    if (value === custom) { manual.value = current().model; manual.focus(); }
    return true;
  });
  group.append(field("Provider", provider), field("Model", picker), manualField);
  if (selected !== "build" && ["Codex", "Muse"].includes(stage.provider)) {
    group.append(field("Reasoning effort", select(stage.effort, WorkbenchProfile.efforts.map(name => [name, name]),
      value => editStage("effort", value))));
  }
  return group;
}

const buildSettings = {
  set_repair_budget: {label: "Repair budget", field: "stages.buildReview.limit", stage: "buildReview", key: "limit"},
  set_builder_effort: {label: "Builder reasoning effort", field: "stages.build.effort", stage: "build", key: "effort"}
};

function cancelCalls() {
  for (const draft of settingsDrafts.values()) {
    draft.revision++;
    if (draft.pending) draft.message = "Draft retained. Apply to retry.";
    draft.pending = false;
  }
}

function buildControl(tool) {
  const spec = buildSettings[tool];
  const profile = data.active;
  const key = profile + "/" + tool;
  const savedValue = () => data.profiles[profile].stages[spec.stage][spec.key];
  if (!settingsDrafts.has(key)) settingsDrafts.set(key, {value: savedValue(), revision: 0, message: "", pending: false});
  const draft = settingsDrafts.get(key);
  const input = tool === "set_repair_budget" ? element("input") :
    select(draft.value, WorkbenchProfile.efforts.map(value => [value, value]), () => true);
  if (tool === "set_repair_budget") Object.assign(input, {type: "range", min: 1, max: 20, step: 1});
  input.value = draft.value;
  const draftLabel = element("output", "", String(draft.value));
  const saved = element("small");
  const status = element("p", "tool-result");
  status.setAttribute("role", "status");
  const box = element("div", "build-control");
  box.dataset.tool = tool;
  function refresh() {
    saved.textContent = (hasSavedProfile ? "Last saved · " : "Preset value · ") + savedValue();
    status.textContent = draft.message;
    draftLabel.textContent = String(draft.value);
  }
  function edit() {
    const value = input.type === "range" ? Number(input.value) : input.value;
    if (draft.value !== value) {
      Object.assign(draft, {value, revision: draft.revision + 1, pending: false, message: "Draft ready to apply."});
      refresh();
    }
  }
  input.addEventListener("input", edit);
  input.addEventListener("change", edit);
  const save = button("Apply " + spec.label.toLowerCase(), async () => {
    const revision = ++draft.revision;
    const value = draft.value;
    draft.pending = true;
    draft.message = "Calling " + tool + "…";
    refresh();
    const valid = () => draft.revision === revision && data.active === profile;
    try {
      const result = await callMcp(tool, {profile, value});
      if (!valid()) return;
      if (result?.profile !== profile || result.field !== spec.field || result.value !== value) throw new Error("Unexpected tool result.");
      const stored = apply((_, item) => { item.stages[spec.stage][spec.key] = result.value; }, false);
      draft.message = tool + " returned " + result.value + ". " + (stored ? "Draft updated for " + active().name + "." : "Local save failed. Draft retained.");
      if (stored && view === "workflow") content.querySelector(".layout").firstElementChild.replaceWith(canvas());
    } catch (error) {
      if (!valid()) return;
      draft.message = tool + " failed. " + error.message + " Draft retained.";
    } finally {
      if (valid()) {
        draft.pending = false;
        // A stage change can remount this control while its request is pending.
        const visible = content.querySelector('[data-tool="' + tool + '"]');
        if (visible && visible !== box) visible.replaceWith(buildControl(tool));
        else refresh();
      }
    }
  });
  box.append(field(spec.label, input));
  draftLabel.htmlFor = input.id;
  if (input.type === "range") box.append(draftLabel);
  box.append(element("div", "section-row", saved, save), status);
  refresh();
  return box;
}

function inspector() {
  const role = roleById(selected);
  const stage = current();
  const badge = element("span", "badge", role.kind === "Audit" ? "Read-only audit" : role.id === "build" ? "Scoped writes" : role.kind === "Gate" ? "Runtime gate" : "Planning");
  const head = element("div", "panel-head", element("div", "",
    element("div", "inspector-title", stageIcon(role), element("h2", "", role.name)),
    element("p", "", role.description)), badge);
  const body = element("div", "panel-body");
  if (role.kind !== "Gate") {
    body.append(agentFields(stage));
    if (role.id === "build") {
      body.append(element("section", "build-settings", element("h3", "", "Build controls · " + active().name),
        buildControl("set_repair_budget"), buildControl("set_builder_effort")));
    }
  }
  if (role.kind === "Audit") {
    body.append(element("div", "audit-fields",
      checkbox("Include this audit", stage.enabled, value => editStage("enabled", value, true)),
      element("div", "form-grid",
        field(role.id === "planReview" ? "On a finding" : "On a code finding", select(stage.route, WorkbenchProfile.decisions[role.id].map(key => [key, routeLabels[key]]), value => editStage("route", value, true))),
        ...(role.id === "buildReview" ? [] : [field("Return limit", control("number", stage.limit, value => editStage("limit", Number(value), true), {min: 1, max: 20, step: 1}))])),
      ...(role.id === "planReview" ? [] : [
        field("On a requirements finding", select(stage.requirementsRoute, ["plan", "stop"].map(key => [key, routeLabels[key]]), value => editStage("requirementsRoute", value, true)))
      ])));
    if (role.id === "buildReview") body.append(buildControl("set_repair_budget"));
  }
  body.append(field(role.kind === "Gate" ? "Gate rules" : "Stage instructions", control("textarea", stage.instructions,
    value => editStage("instructions", value), {maxLength: 20000, rows: 3})));
  body.append(documentSection(stage.docs, false));
  const footer = element("div", "panel-foot section-row",
    element("span", "", "Apply the profile to use these settings on future runs."), button("Preview instructions", () => {
      const text = WorkbenchProfile.stagePrompt(active(), selected, data.documents);
      showDialog(role.name + " instructions", element("pre", "", text),
        button("Download instructions", () => download(role.id + "-instructions.md", text, "text/markdown")));
    }));
  return element("aside", "panel", head, body, footer);
}

function docName(doc) {
  return doc.source === "Upload" ? doc.filename : doc.name;
}

function showDocument(doc) {
  showDialog(docName(doc), element("p", "copy", doc.source + " · " + doc.filename), element("pre", "", doc.content));
}

function documentSection(ids, shared) {
  const chips = element("div", "doc-chips");
  for (const doc of data.documents.filter(item => ids.includes(item.id))) {
    chips.append(button(docName(doc), () => showDocument(doc), "doc-chip"));
  }
  if (!ids.length) chips.append(element("small", "", "No documents attached."));
  return element("section", "", element("div", "section-row",
    element("h3", "", shared ? "Shared documents" : "Stage documents"), button("Manage attachments", () => chooseDocuments(shared))), chips);
}

function chooseDocuments(shared) {
  const list = element("div", "library");
  const ids = shared ? active().sharedDocs : current().docs;
  for (const doc of data.documents) {
    list.append(checkbox(docName(doc) + " · " + doc.source, ids.includes(doc.id), checked =>
      apply((_, profile, stage) => {
        const target = shared ? profile : stage;
        const key = shared ? "sharedDocs" : "docs";
        target[key] = checked ? [...new Set([...target[key], doc.id])] : target[key].filter(id => id !== doc.id);
      })));
  }
  showDialog(shared ? "Attach shared documents" : "Attach documents to " + roleById(selected).name,
    element("p", "copy", "Selected documents are included in the instruction preview for this profile."), list);
}

function documentLibrary() {
  const list = element("div", "library");
  for (const doc of data.documents) {
    const attached = WorkbenchProfile.roles.filter(role => active().stages[role.id].docs.includes(doc.id)).map(role => role.name);
    if (active().sharedDocs.includes(doc.id)) attached.unshift("Shared");
    const buttons = element("div", "actions", button("View", () => showDocument(doc)));
    if (doc.source === "Upload") buttons.append(button("Remove", () => {
      showDialog("Remove " + doc.filename, element("p", "copy", "This removes the local copy and its attachments from both profiles."), button("Remove document", () => {
        if (apply(next => {
          next.documents = next.documents.filter(item => item.id !== doc.id);
          for (const profile of Object.values(next.profiles)) {
            profile.sharedDocs = profile.sharedDocs.filter(id => id !== doc.id);
            for (const stage of Object.values(profile.stages)) stage.docs = stage.docs.filter(id => id !== doc.id);
          }
        })) dialog.close();
      }, "button primary"));
    }));
    list.append(element("div", "doc-row", element("div", "", element("strong", "", docName(doc)),
      element("span", "", doc.source + " · " + (attached.join(", ") || "Unassigned in this profile"))), buttons));
  }
  return element("section", "panel", heading("Instruction library", data.documents.length + " documents",
    button("Upload documents", () => byId("document-files").click(), "button primary")), element("div", "panel-body", list));
}

function rulesPanel() {
  return element("section", "panel", heading(active().name, "Shared rules appear first in each stage instruction preview."),
    element("div", "panel-body",
      field("Profile name", control("text", active().name, value => {
        if (!apply((_, item) => { item.name = value.trim(); }, false)) return false;
        content.querySelector(".panel-head h2").textContent = active().name;
        return true;
      }, {maxLength: 80})),
      field("Instructions for all stages", control("textarea", active().rules, value => apply((_, item) => { item.rules = value; }, false), {rows: 5, maxLength: 20000})),
      documentSection(active().sharedDocs, true),
      field("Project checks (JSON)", control("textarea", jsonText(data.checks), value =>
        apply(next => { next.checks = JSON.parse(value); }, false), {rows: 6})),
      field("Permitted app tool names (one per line)", control("textarea", (data.permittedTools || []).join("\n"),
        value => apply(next => { next.permittedTools = value.split(/\s+/).filter(Boolean); }, false), {rows: 3}))));
}

function preview() {
  const scenarios = [["pass", "All stages pass"], ["planReview", "Plan audit finds a requirements issue"],
    ["requirements", "Build audit reopens requirements"], ["checks", "A project check fails"],
    ["buildReview", "Build audit finds a code issue"], ["finalReview", "Final audit finds a code issue"],
    ["verify", "Final verification finds a repairable issue"], ["limit", "Build findings exhaust the repair budget"]];
  const result = element("ol", "run-list");
  const update = value => {
    const scenario = value === "pass" ? {} : value === "limit" ? {buildReview: 21}
      : value === "requirements" ? {buildReview: 1, requirements: true} : {[value]: 1};
    result.replaceChildren(...WorkbenchProfile.simulate(active(), scenario).map(row => element("li", "", row)));
    return true;
  };
  const selector = select("pass", scenarios, update);
  update("pass");
  showDialog("Run simulation", element("p", "copy", "Simulate routes and retry limits using scripted audit outcomes."), field("Scenario", selector), result);
}

function render() {
  clearTimeout(historyTimer);
  const [title, description] = titles[view];
  byId("profile-group").hidden = ["history", "live"].includes(view);
  byId("view-title").textContent = title;
  byId("view-description").textContent = description;
  for (const tab of document.querySelectorAll("[data-profile]")) tab.setAttribute("aria-pressed", String(tab.dataset.profile === data.active));
  for (const item of document.querySelectorAll("[data-view]")) {
    if (item.dataset.view === view) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const panel = view === "workflow" ? element("div", "layout", canvas(), inspector())
    : view === "live" ? livePanel() : view === "history" ? historyPanel() : view === "documents" ? documentLibrary() : rulesPanel();
  content.replaceChildren(panel);
}

const historyStageNames = new Map(Object.entries({
  plan: "Plan", plan_review: "Plan audit", question: "Awaiting an answer",
  baseline: "Baseline checks", build: "Build & repair", building: "Building",
  checks: "Project checks", build_review: "Build audit", final_review: "Final audit",
  final_skip: "Record final audit skip", finish: "Verify & finish", completed: "Completed", stopped: "Stopped", paused: "Paused", blocked: "Blocked"
}));
const stageName = id => historyStageNames.get(id) || id || "Unavailable";
const localDateTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short"
});

function historyTime(value) {
  const date = new Date(value || NaN);
  if (Number.isNaN(date.valueOf())) return element("span", "", "Time unavailable");
  return Object.assign(element("time", "", localDateTime.format(date)), {dateTime: value, title: value});
}

function transitionRows(rows) {
  const list = element("ol", "timeline transitions");
  for (const row of rows) {
    const title = element("div", "event-title", element("strong", "", "Entered " + stageName(row.stage)));
    if (row.assignedTo) title.append(element("span", "assignment", "Assigned to " + row.assignedTo));
    const li = element("li", "", title, historyTime(row.time));
    const result = row.previousResult;
    const sourceLabel = row.fromStage ? stageName(row.fromStage) : "Unknown stage";
    if (result?.verdict) li.append(element("div", "event-verdict", sourceLabel + " verdict · " + result.verdict));
    const details = element("details", "checkpoint", element("summary", "", "Checkpoint details"));
    details.dataset.record = row.source;
    details.append(element("p", "", "Recorded by " + row.actor),
      element("code", "", "Destination stage · " + row.stage),
      element("code", "", "Previous stage · " + (row.fromStage || "Unavailable")),
      element("code", "", "Recorded time · " + (row.recordedTime ?? "Unavailable")),
      element("code", "", row.source));
    if (row.id != null) details.append(element("code", "", "Checkpoint ID · " + row.id));
    if (result) {
      const text = result.finding || result.detail?.plan || JSON.stringify(result.detail, null, 2);
      details.append(element("p", "", sourceLabel + " record"), element("pre", "", text));
      if (result.detail?.criteria) details.append(element("pre", "", JSON.stringify(result.detail.criteria, null, 2)));
    }
    li.append(details);
    list.append(li);
  }
  return list;
}

function historyRows(rows) {
  const list = element("ol", "timeline");
  for (const row of rows) {
    const title = element("div", "event-title", element("strong", "", stageName(row.stage)));
    if (row.verdict) title.append(element("span", "event-verdict", row.verdict));
    const li = element("li", "", title, element("small", "", row.actor + " · ", historyTime(row.time)));
    if (row.finding) li.append(element("p", "", row.finding));
    if (row.source) li.append(element("code", "", row.source));
    list.append(li);
  }
  return list;
}

function recordedDetails(response) {
  const box = element("div", "history-details");
  for (const warning of response.warnings) box.append(element("p", "evidence-warning", warning));
  const run = response.run;
  if (!run) { box.append(element("p", "", "No recorded runs.")); return box; }
  box.append(element("code", "run-id", run.id));
  if (run.stage === "completed") {
    for (const host of projectState?.host_links || []) {
      const url = new URL(host.url);
      url.searchParams.set("workbenchRun", run.id);
      if (url.origin === new URL(document.referrer || location.href).origin) continue;
      const link = element("a", "button", "Open in " + host.name);
      link.href = url.href; link.target = "_blank"; link.rel = "noopener";
      box.append(link);
    }
  }
  if (run.action) box.append(element("p", "run-action", run.action));
  box.append(element("div", "stage-status", element("small", "", "Latest recorded stage"),
    element("strong", "", stageName(run.stage))));
  if (run.blocker) box.append(element("p", "evidence-warning", "Blocker · " + run.blocker));
  box.append(element("h3", "", "Check receipts"));
  if (!run.checks.length) box.append(element("p", "copy", "No recorded check results."));
  for (const check of run.checks) box.append(element("div", "check-receipt", element("strong", "", check.stage), element("span", "", check.verdict)));
  if (run.transitions.length) box.append(element("h3", "", "Loop transitions"), transitionRows(run.transitions));
  const receipts = element("details", "", element("summary", "", "Task events (" + run.events.length + ")"), historyRows(run.events));
  receipts.dataset.record = "events";
  receipts.open = !run.transitions.length;
  box.append(receipts);
  return box;
}

function historyPanel() {
  const picker = element("select");
  const message = element("p", "history-status", "Reading local records…");
  message.setAttribute("role", "status");
  const body = element("div", "");
  const panel = element("section", "panel", heading("Recorded runs"), element("div", "panel-body",
    field("Recorded run", picker), message, body));
  let request = 0;
  let displayed = "";
  let options = "";
  async function refresh() {
    clearTimeout(historyTimer);
    const turn = ++request;
    const currentPanel = () => panel.isConnected && turn === request;
    try {
      const response = await callMcp("inspect_run", selectedRun ? {runId: selectedRun} : {});
      if (!currentPanel()) return;
      const choices = [["", response.active ? "Follow active run" : "Follow latest run"], ...response.ids.map(id => [id, id])];
      if (options !== JSON.stringify(choices)) {
        picker.replaceChildren(...choices.map(([key, label]) => Object.assign(element("option", "", label), {value: key})));
        picker.value = selectedRun;
        options = JSON.stringify(choices);
      }
      const fingerprint = JSON.stringify([response.run, response.warnings]);
      if (displayed !== fingerprint) {
        const details = recordedDetails(response);
        let focusTarget;
        if (response.run && body.querySelector(".run-id")?.textContent === response.run.id) {
          const states = new Map(Array.from(body.querySelectorAll("details[data-record]"), node => [node.dataset.record, node.open]));
          const focused = document.activeElement.closest("details")?.dataset.record;
          for (const node of details.querySelectorAll("details[data-record]")) {
            if (states.has(node.dataset.record)) node.open = states.get(node.dataset.record);
            if (node.dataset.record === focused) focusTarget = node.querySelector("summary");
          }
        }
        body.replaceChildren(details);
        focusTarget?.focus({preventScroll: true});
        displayed = fingerprint;
      }
      message.textContent = "Connected · Updates every two seconds.";
    } catch (error) {
      if (currentPanel()) message.textContent = "Cannot refresh run history. " + error.message + " Retrying…";
    } finally {
      if (currentPanel()) historyTimer = setTimeout(refresh, 2000);
    }
  }
  picker.addEventListener("change", () => {
    selectedRun = picker.value;
    body.replaceChildren();
    displayed = "";
    message.textContent = "Reading selected run…";
    refresh();
  });
  queueMicrotask(refresh);
  return panel;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], {type}));
  const link = element("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const jsonText = value => JSON.stringify(value, null, 2) + "\n";
const jsonDownload = (name, value) => download(name, jsonText(value), "application/json");

document.querySelectorAll("[data-view]").forEach(node => node.addEventListener("click", () => {
  view = node.dataset.view;
  render();
}));
document.querySelectorAll("[data-profile]").forEach(node => node.addEventListener("click", () => {
  if (data.active !== node.dataset.profile && apply(next => { next.active = node.dataset.profile; }, false)) {
    cancelCalls();
    render();
  }
}));
byId("close-dialog").addEventListener("click", () => dialog.close());
byId("export").addEventListener("click", () => {
  const archive = element("a", "button", "Download installed kit");
  archive.href = "api/package";
  archive.download = "workbench-kit.zip";
  showDialog("Export profile", button("Download draft JSON", () =>
    jsonDownload("workbench-profile.json", data), "button primary"), archive,
    element("p", "copy", "The kit includes the applied project profile."));

});
byId("import").addEventListener("click", () => byId("profile-file").click());
byId("profile-file").addEventListener("change", async event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    if (file.size > 5500000) throw new Error("The profile file is too large.");
    const imported = WorkbenchProfile.validate(JSON.parse(await file.text()));
    showDialog("Import profile", element("p", "copy", "Load both profiles and their documents from " + file.name + "?"),
      button("Load profile draft", () => {
        if (apply(next => Object.assign(next, imported), false)) {
          cancelCalls();
          settingsDrafts.clear();
          render();
          dialog.close();
          notify("Profile loaded. Apply it to use it on future runs.");
        }
      }, "button primary"));
  } catch (error) {
    notify("Import failed. " + error.message);
  }
});
byId("document-files").addEventListener("change", async event => {
  const files = Array.from(event.target.files);
  event.target.value = "";
  if (!files.length) return;
  try {
    const additions = [];
    for (const file of files) {
      if (!/\.(md|txt|json|ya?ml|toml)$/i.test(file.name) || file.size > 350000) {
        throw new Error(file.name + " must be a supported text file of 350 KB or less.");
      }
      const content = await file.text();
      if (!content.trim() || content.includes("\0")) throw new Error(file.name + " needs readable text.");
      additions.push({id: crypto.randomUUID(), name: file.name.slice(0, 120), filename: file.name.slice(0, 150), source: "Upload", content});
    }
    if (apply(next => next.documents.push(...additions))) notify(additions.length + " document(s) added.");
  } catch (error) {
    notify("Upload failed. " + error.message);
  }
});
byId("apply-profile").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api("profile", data);
    projectState.profile_applied = true;
    button.textContent = "Apply profile";
    notify("Project profile applied to future runs.");
  } catch (error) { notify(error.message); }
  finally { button.disabled = false; }
});
loadProject().catch(error => { content.textContent = error.message; });
