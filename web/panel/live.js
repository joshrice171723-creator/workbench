"use strict";

function livePanel() {
  const panel = element("section", "panel");
  const controls = element("div", "panel-body");
  const results = element("ol", "timeline");
  const status = element("p", "history-status");
  status.setAttribute("role", "status");
  panel.append(heading("Task activity"), controls, status, results);
  let taskId, cursor = 0, formKey, jobId;
  async function submit(fn) {
    try { await fn(); formKey = null; }
    catch (error) { status.textContent = error.message; }
  }
  function createTask() {
    const action = element("textarea");
    const scope = element("textarea");
    const mode = select("build", ["build", "feature", "refactor", "audit"].map(x => [x, x]), () => true);
    const create = button("Create task", () => submit(async () => {
      if (byId("apply-profile").textContent === "Apply changes") throw Error("Apply your profile changes first.");
      if (!stateProfileApplied()) throw Error("Apply a profile before creating a panel run.");
      const saved = await api("task", {mode: mode.value, action: action.value, scope: scope.value});
      status.textContent = "Created " + saved.created.data.task_id;
    }), "button primary");
    return element("div", "", field("Mode", mode), field("Action", action), field("Scope", scope), create);
  }
  function taskForm(state, task, running) {
    if (!task) return createTask();
    if (["completed", "stopped"].includes(task.status)) {
      return element("div", "", element("h3", "", task.status === "completed" ? "Run completed" : "Run stopped"),
        element("p", "", task.action), element("p", "", task.lifecycle?.reason || ""),
        element("h3", "", "Start another task"), createTask());
    }
    const title = element("h3", "", task.action);
    const form = element("div", "", title, element("code", "", task.id));
    const question = state.questions.find(q => q.required && !task.answers[q.id]);
    if (task.status === "paused") {
      form.append(button("Resume task", () => submit(() => api("task/action", {action: "resume", id: task.id}))));
    } else if (question) {
      const choice = select("", [["", "Select an answer"], ...question.options.map(v => [v, v])], () => true);
      form.append(field(question.text, choice), button("Record answer", () => submit(() =>
        api("answer", {question: question.id, option: choice.value}))));
    } else if (running) {
      form.append(button("Cancel run", () => submit(() => api("chat/cancel", {id: running.id}))));
    } else {
      const answer = element("textarea");
      if (task.question) form.append(field(task.question, answer));
      form.append(button(task.question ? "Submit answer and resume" : "Run task", () => submit(async () => {
        const reply = await api("chat", {message: task.question ? answer.value : "/run"});
        jobId = reply.id;
        status.textContent = reply.response || "Run started.";
      }), "button primary"));
    }
    return form;
  }
  async function refresh() {
    if (!panel.isConnected) return;
    try {
      const state = await api("live");
      if (!panel.isConnected) return;
      const task = state.active_task;
      const running = state.jobs.find(j => j.task_id === task?.id && ["starting", "running", "cancelling"].includes(j.state));
      const key = JSON.stringify([task?.id, task?.status, task?.question, task?.answers, running?.id]);
      if (key !== formKey) { controls.replaceChildren(taskForm(state, task, running)); formKey = key; }
      const job = state.jobs.find(j => j.id === jobId);
      if (job?.error) status.textContent = job.error;
      if (task) {
        if (taskId !== task.id) { taskId = task.id; cursor = 0; results.replaceChildren(); }
        const page = await api("events?id=" + encodeURIComponent(taskId) + "&after=" + cursor);
        for (const e of page.events) results.append(element("li", "", element("strong", "", e.activity),
          element("small", "", [stageName(e.stage), e.actor, new Date(e.timestamp).toLocaleTimeString()].join(" · "))));
        cursor = page.cursor;
      }
    } catch (error) { status.textContent = error.message; }
    if (panel.isConnected) historyTimer = setTimeout(refresh, 900);
  }
  queueMicrotask(refresh);
  return panel;
}
