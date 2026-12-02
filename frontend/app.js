"use strict";

const byId = id => document.getElementById(id);
const authForm = byId("auth-form");
const generateForm = byId("generate-form");
const practiceForm = byId("practice-form");
const answerForm = byId("answer-form");
const tutorForm = byId("tutor-form");
const topicSelect = practiceForm.elements.topic;
const materialInput = byId("material-input");
const notesField = generateForm.elements.notes;
const pages = [...document.querySelectorAll("[data-page]")];
const MAX_UPLOAD = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ["pdf", "docx", "pptx", "txt"];
const TIMER_CHOICES = [0, 900, 1800, 3600];
const THEME_KEY = "study-tutor-theme";

let authMode = "login";
let user;
let progress;
let quiz;
let quickTopic;
let timer;
let busy = false;
let explainPrompt = "";
let bankQuestions = [];
let bankTopic = "";
let bankQuery = "";
let bankSort = "id";
let mistakeTopic = "";
let mistakeQuery = "";
let materialSource = "upload";
let lastPage = "";
let currentPage = "";

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

async function api(route, options) {
  const response = await fetch("/api/" + route, options);
  const contents = await response.json();
  if (!response.ok) {
    if (response.status === 401 && user) {
      user = null;
      resetQuiz();
      byId("workspace").hidden = true;
      byId("auth").hidden = false;
      status("auth-status", contents.error, true);
    }
    throw new Error(contents.error);
  }
  return contents;
}

function post(body) {
  return { method: "POST", body };
}

function status(id, text = "", error = false) {
  const message = byId(id);
  if (!message) return;
  message.textContent = text;
  message.classList.toggle("error", error);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function listItem(title, details) {
  const item = element("article", "", "list-item");
  item.append(element("strong", title));
  for (const detail of details) item.append(element("p", detail, "muted"));
  return item;
}

function action(text, handler, className = "button ghost") {
  const button = element("button", text, className);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "") + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  for (const button of document.querySelectorAll("[id^='theme-toggle']")) {
    button.setAttribute("aria-pressed", String(dark));
  }
  byId("theme-icon").textContent = dark ? "☀" : "☾";
  byId("theme-icon-mobile").textContent = dark ? "☀" : "☾";
  byId("theme-label").textContent = dark ? "Light mode" : "Dark mode";
  byId("theme-toggle-mobile").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  document.querySelector('meta[name="theme-color"]').setAttribute("content", dark ? "#0d1526" : "#101b32");
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch (error) { /* private mode */ }
}

try {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved) applyTheme(saved);
  else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) applyTheme("dark");
} catch (error) { /* storage unavailable */ }

byId("theme-toggle").addEventListener("click", toggleTheme);
byId("theme-toggle-mobile").addEventListener("click", toggleTheme);

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

function toast(message, kind = "ok", options = {}) {
  const host = byId("toasts");
  const node = element("div", "", "toast" + (kind === "error" ? " error" : ""));
  node.append(element("span", message, "toast-text"));
  if (options.actionLabel && options.onAction) {
    const undo = element("button", options.actionLabel, "toast-action");
    undo.type = "button";
    undo.addEventListener("click", () => {
      options.onAction();
      node.remove();
    });
    node.append(undo);
  }
  host.append(node);
  const life = options.actionLabel ? 7000 : 3800;
  window.setTimeout(() => {
    node.style.opacity = "0";
    node.style.transform = "translateY(6px)";
    window.setTimeout(() => node.remove(), 200);
  }, life);
  return node;
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

const pageSubtitles = {
  dashboard: "Your progress at a glance",
  materials: "Turn material into practice",
  practice: "Test what you know",
  history: "Every attempt you have saved",
  mistakes: "Fix the questions you missed",
  tutor: "Ask anything about your coursework"
};

function pageName(page) {
  return byId(page.dataset.page).querySelector(".page-heading h1")?.textContent
    || page.textContent.trim().replace(/^\S+\s+/, "");
}

function setPage(scroll = false) {
  const requested = location.hash.slice(1);
  const page = pages.find(link => link.dataset.page === requested) || pages[0];
  for (const link of pages) {
    const view = byId(link.dataset.page);
    const active = link === page;
    view.hidden = !active;
    // Hidden views must not stay reachable by keyboard.
    if (active) view.removeAttribute("inert");
    else view.setAttribute("inert", "");
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.querySelector(".main")?.classList.toggle("is-home", page.dataset.page === "dashboard");
  byId("page-name").textContent = pageName(page);
  byId("page-sub").textContent = pageSubtitles[page.dataset.page] || "";
  byId("page-actions").hidden = page.dataset.page === "dashboard";
  currentPage = page.dataset.page;
  if (scroll) window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  const active = pages.find(link => link.dataset.page === currentPage);
  active?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
}

function go(page) {
  if (location.hash === "#" + page) setPage(true);
  else location.hash = page;
}

window.addEventListener("hashchange", () => setPage(true));

document.addEventListener("click", event => {
  const button = event.target.closest("[data-quick]");
  if (button) go(button.dataset.quick);
});

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */

document.querySelectorAll("[data-auth]").forEach(button => {
  button.addEventListener("click", () => {
    authMode = button.dataset.auth;
    const signup = authMode === "signup";
    document.querySelectorAll("[data-auth]").forEach(tab => tab.setAttribute("aria-pressed", String(tab === button)));
    byId("name-label").hidden = !signup;
    authForm.elements.name.required = signup;
    authForm.elements.id.type = signup ? "email" : "text";
    authForm.elements.pw.minLength = signup ? 8 : 0;
    authForm.elements.pw.autocomplete = signup ? "new-password" : "current-password";
    byId("account-label").textContent = signup ? "Gmail, Siswamail, or another email" : "Email or existing user ID";
    byId("auth-title").textContent = signup ? "Create your account" : "Welcome back";
    byId("auth-description").textContent = signup ? "Set up your study workspace." : "Sign in to your study workspace.";
    byId("auth-submit").textContent = signup ? "Create account" : "Sign in";
    status("auth-status");
    authForm.elements.id.focus();
  });
});

authForm.addEventListener("submit", async event => {
  event.preventDefault();
  byId("auth-submit").disabled = true;
  status("auth-status");
  try {
    const account = await api(authMode, post(new URLSearchParams(new FormData(authForm))));
    authForm.reset();
    await enterWorkspace(account);
  } catch (error) {
    status("auth-status", error.message, true);
  } finally {
    byId("auth-submit").disabled = false;
  }
});

async function enterWorkspace(account) {
  user = account;
  byId("profile-name").textContent = user.name;
  byId("avatar").textContent = Array.from(user.name.trim())[0]?.toUpperCase() || "?";
  byId("greeting").textContent = "Welcome, " + user.name;
  byId("auth").hidden = true;
  byId("workspace").hidden = false;
  setPage();
  try {
    await Promise.all([refreshBank(), refreshProgress()]);
  } catch (error) {
    status("app-status", error.message, true);
  }
}

byId("signout").addEventListener("click", async () => {
  try {
    await api("logout", post());
    location.replace(location.pathname);
  } catch (error) {
    status("app-status", error.message, true);
  }
});

/* ------------------------------------------------------------------ */
/* Question bank                                                       */
/* ------------------------------------------------------------------ */

function fillTopicFilter(select, topics, allLabel, keep = "") {
  const previous = select.value || keep;
  select.replaceChildren();
  const all = element("option", allLabel);
  all.value = "";
  select.append(all);
  for (const topic of topics) {
    const option = element("option", topic);
    option.value = topic;
    select.append(option);
  }
  select.value = topics.some(topic => topic.toLowerCase() === previous.toLowerCase()) ? previous : "";
}

function bankCard(item) {
  const isMcq = Array.isArray(item.options);
  const card = element("article", "", "bank-card");
  const top = element("div", "", "bank-top");
  const topicPill = element("span", item.topic, "pill");
  const idTag = element("span", item.id, "id-tag");
  const badge = element("span",
    (isMcq ? "MCQ" : "Fill-in-the-Blank") + " · " + item.points + (item.points === 1 ? " mark" : " marks"),
    "badge " + (isMcq ? "badge-mcq" : "badge-fill"));
  top.append(topicPill, idTag, badge);
  card.append(top, element("p", item.prompt, "bank-prompt"));
  if (isMcq) {
    card.append(element("p", item.options.map((text, index) => "ABCD"[index] + ". " + text).join("   "), "bank-options"));
  }

  const actions = element("div", "", "bank-actions");
  const remove = action("Delete", async () => {
    remove.disabled = true;
    try {
      const result = await api("delete?" + new URLSearchParams({ id: item.id }), post());
      const removed = result.removed;
      toast("Deleted " + item.id + ".", "ok", {
        actionLabel: "Undo",
        onAction: async () => {
          if (!removed?.line) return;
          try {
            await api("restore", post(removed.line));
            toast("Restored " + removed.id + ".", "ok");
            await refreshBank(bankTopic);
            await refreshProgress();
          } catch (error) {
            toast(error.message, "error");
          }
        }
      });
      await refreshBank(bankTopic);
      await refreshProgress();
    } catch (error) {
      remove.disabled = false;
      toast(error.message, "error");
    }
  }, "button mini-delete");
  actions.append(remove, action("Practice this topic", () => practiceTopic(item.topic)));
  card.append(actions);
  return card;
}

async function refreshBank(preferred = topicSelect.value) {
  bankQuestions = await api("questions");
  const topics = new Map();
  for (const item of bankQuestions) topics.set(item.topic.toLowerCase(), item.topic);
  const topicNames = [...topics.values()].sort((a, b) => a.localeCompare(b));

  topicSelect.replaceChildren();
  for (const topic of topicNames) {
    const option = element("option", topic);
    option.value = topic;
    topicSelect.append(option);
  }
  if (!topicNames.length) {
    const empty = element("option", "Generate questions to add a topic");
    empty.value = "";
    topicSelect.append(empty);
  } else {
    topicSelect.value = topics.get(String(preferred || "").toLowerCase()) || topicNames[0];
  }

  fillTopicFilter(byId("bank-topic-filter"), topicNames, "All topics", bankTopic);
  if (!topicNames.some(topic => topic.toLowerCase() === bankTopic.toLowerCase())) bankTopic = "";
  renderBank();

  byId("start-practice").disabled = !topicNames.length || Boolean(quiz);
}

function visibleBankQuestions() {
  let visible = bankQuestions;
  if (bankTopic) visible = visible.filter(item => item.topic.toLowerCase() === bankTopic.toLowerCase());
  const query = bankQuery.trim().toLowerCase();
  if (query) {
    visible = visible.filter(item => item.prompt.toLowerCase().includes(query)
      || item.id.toLowerCase().includes(query)
      || item.topic.toLowerCase().includes(query));
  }
  const sorted = [...visible];
  if (bankSort === "topic") sorted.sort((a, b) => a.topic.localeCompare(b.topic) || a.id.localeCompare(b.id));
  else if (bankSort === "type") sorted.sort((a, b) => Number(Boolean(b.options)) - Number(Boolean(a.options)) || a.id.localeCompare(b.id));
  else sorted.sort((a, b) => b.id.localeCompare(a.id));
  return sorted;
}

function renderBank() {
  const bank = byId("bank");
  bank.replaceChildren();
  const visible = visibleBankQuestions();
  for (const item of visible) bank.append(bankCard(item));
  if (!visible.length) {
    const message = bankQuestions.length
      ? (bankQuery.trim() ? "No questions match your search." : "No questions for this topic.")
      : "No questions yet. Add material to generate your first quiz.";
    bank.append(element("p", message, "muted filter-empty"));
  }
  byId("bank-count").textContent = bankQuestions.length
    ? visible.length + " of " + bankQuestions.length + " question" + (bankQuestions.length === 1 ? "" : "s")
    : "";
  status("bank-status");
}

byId("bank-topic-filter").addEventListener("change", event => {
  bankTopic = event.currentTarget.value;
  renderBank();
});

byId("bank-search").addEventListener("input", event => {
  bankQuery = event.currentTarget.value;
  renderBank();
});

byId("bank-sort").addEventListener("change", event => {
  bankSort = event.currentTarget.value;
  renderBank();
});

/* ------------------------------------------------------------------ */
/* Progress, heatmap, history and mistake notebook                     */
/* ------------------------------------------------------------------ */

function mistakeCard(mistake, topic, attemptId) {
  const card = element("article", "", "mistake-card");
  const top = element("div", "", "mistake-top");
  top.append(element("span", topic, "pill"), element("span", attemptId, "id-tag"));
  card.append(top, element("p", mistake.prompt, "mistake-prompt"));

  const answers = element("div", "", "answer-grid");
  const wrong = element("div", "", "answer-box answer-wrong");
  wrong.append(element("span", "Your answer"), element("strong", mistake.answer || "Unanswered"));
  const right = element("div", "", "answer-box answer-right");
  right.append(element("span", "Correct answer"), element("strong", mistake.expected || "—"));
  answers.append(wrong, right);
  card.append(answers);

  const actions = element("div", "", "mistake-actions");
  actions.append(
    action("Explain with AI tutor", () => openTutor(mistakePrompt(mistake), "mistakes")),
    action("Practice this topic", () => practiceTopic(topic)));
  card.append(actions);
  return card;
}

function allMistakeEntries() {
  const all = [];
  for (const attempt of progress?.history || []) {
    for (const mistake of attempt.mistakes) all.push({ mistake, topic: attempt.topic, attemptId: attempt.id });
  }
  return all;
}

function renderMistakes() {
  const allMistakes = allMistakeEntries();
  const topics = [...new Map(allMistakes.map(item => [item.topic.toLowerCase(), item.topic])).values()]
    .sort((a, b) => a.localeCompare(b));
  fillTopicFilter(byId("mistake-topic-filter"), topics, "All topics", mistakeTopic);
  if (!topics.some(topic => topic.toLowerCase() === mistakeTopic.toLowerCase())) mistakeTopic = "";

  const list = byId("mistake-list");
  list.replaceChildren();
  let visible = allMistakes;
  if (mistakeTopic) {
    visible = visible.filter(item => item.topic.toLowerCase() === mistakeTopic.toLowerCase());
  }
  const query = mistakeQuery.trim().toLowerCase();
  if (query) {
    visible = visible.filter(item => item.mistake.prompt.toLowerCase().includes(query)
      || item.mistake.expected.toLowerCase().includes(query)
      || item.topic.toLowerCase().includes(query));
  }
  for (const item of visible) list.append(mistakeCard(item.mistake, item.topic, item.attemptId));
  if (!visible.length) {
    const message = allMistakes.length
      ? (query.trim() ? "No mistakes match your search." : "No mistakes for this topic. Nice work.")
      : "Missed questions will appear here after a quiz.";
    list.append(element("p", message, "muted filter-empty"));
  }
  status("mistake-status");
}

byId("mistake-topic-filter").addEventListener("change", event => {
  mistakeTopic = event.currentTarget.value;
  renderMistakes();
});

byId("mistake-search").addEventListener("input", event => {
  mistakeQuery = event.currentTarget.value;
  renderMistakes();
});

async function refreshProgress() {
  progress = await api("progress");
  byId("metric-attempts").textContent = progress.attemptCount;
  byId("metric-accuracy").textContent = progress.accuracy === null ? "—" : progress.accuracy + "%";
  byId("metric-topics").textContent = progress.topics.length;
  const heatmap = byId("heatmap");
  const recommendations = byId("recommendations");
  const history = byId("history-list");
  heatmap.replaceChildren();
  recommendations.replaceChildren();
  history.replaceChildren();

  for (const topic of progress.topics) {
    const level = topic.percent < 60 ? "low" : topic.percent < 80 ? "medium" : "high";
    const tile = element("div", "", "heat-tile " + level);
    tile.append(element("span", topic.name), element("strong", topic.percent + "%"),
      element("small", topic.attempts + (topic.attempts === 1 ? " attempt" : " attempts")));
    heatmap.append(tile);
  }
  for (const topic of progress.topics.slice(0, 3)) {
    const item = listItem(topic.name, [topic.recommendation]);
    item.append(action("Practice topic", () => practiceTopic(topic.name)));
    recommendations.append(item);
  }
  if (!progress.topics.length) {
    heatmap.append(element("p", "Results appear after your first quiz.", "muted"));
    recommendations.append(element("p", "Complete a quiz to get a personalized revision plan.", "muted"));
  }
  const focus = progress.topics[0];
  byId("focus-title").textContent = focus ? "Quick review: " + focus.name : "Ready for your next exam?";
  byId("focus-copy").textContent = focus
    ? "Spend fifteen minutes on your lowest-scoring topic, starting with questions you missed."
    : "Take a practice quiz to see which topics to revise first.";
  byId("quick-review").textContent = focus ? "Start quick review" : "Go to practice";

  for (const attempt of progress.history) {
    history.append(listItem(attempt.topic + " · " + attempt.score + "/" + attempt.total + " marks", [attempt.id]));
  }
  if (!history.children.length) history.append(element("p", "Your completed attempts will appear here.", "muted"));
  renderMistakes();

  const achievements = byId("achievements");
  achievements.replaceChildren();
  for (const [title, detail, earned] of [
    ["First quiz", "Complete your first quiz", progress.attemptCount >= 1],
    ["Perfect score", "Earn full marks on a quiz", progress.perfectCount >= 1],
    ["Topic explorer", "Practice three different topics", progress.topics.length >= 3]
  ]) {
    const badge = element("div", "", "achievement");
    badge.dataset.earned = earned;
    badge.append(element("strong", title), element("p", earned ? "Earned" : detail, "muted"));
    achievements.append(badge);
  }
}

function practiceTopic(topic) {
  go("practice");
  const option = [...topicSelect.options].find(item => item.value.toLowerCase() === topic.toLowerCase());
  if (option) {
    topicSelect.value = option.value;
    status("practice-status");
    byId("start-practice").focus();
  } else {
    status("practice-status", "There are no questions left for this topic.", true);
  }
  return Boolean(option);
}

byId("quick-review").addEventListener("click", () => {
  const focus = progress?.topics[0];
  if (!focus) {
    go("practice");
    return;
  }
  if (!practiceTopic(focus.name)) return;
  if (quiz) {
    status("practice-status", "Finish or quit the current quiz before starting quick review.");
    return;
  }
  quickTopic = topicSelect.value;
  practiceForm.elements.mode.value = "900";
  practiceForm.requestSubmit();
});

/* ------------------------------------------------------------------ */
/* Materials: upload tabs, drag and drop, file preview                 */
/* ------------------------------------------------------------------ */

function switchSource(source) {
  materialSource = source;
  for (const tab of document.querySelectorAll("[data-source]")) {
    const selected = tab.dataset.source === source;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  byId("pane-upload").hidden = source !== "upload";
  byId("pane-paste").hidden = source !== "paste";
  if (source === "upload") clearFile();
  else byId("file-drop").classList.remove("is-over");
  status("generate-status");
}

document.querySelectorAll("[data-source]").forEach(tab => {
  tab.addEventListener("click", () => switchSource(tab.dataset.source));
});

/* Arrow keys move between the two source tabs, as expected of a tablist. */
document.querySelector(".segmented").addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = [...document.querySelectorAll("[data-source]")];
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  let next = index;
  if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
  if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = tabs.length - 1;
  switchSource(tabs[next].dataset.source);
  tabs[next].focus();
});

function validateFile(file) {
  if (!file) return "";
  const extension = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return "Unsupported file type" + (extension ? " (." + extension + ")" : "") + ". Upload a PDF, DOCX, PPTX or TXT file.";
  }
  if (file.size > MAX_UPLOAD) return "That file is " + formatSize(file.size) + ". Choose a file no larger than 10 MB.";
  return "";
}

function showFilePreview(file) {
  byId("file-preview").hidden = !file;
  byId("file-preview-name").textContent = file ? file.name : "";
  byId("file-preview-size").textContent = file ? formatSize(file.size) : "";
  const drop = byId("file-drop");
  drop.hidden = Boolean(file);
  drop.classList.remove("is-over");
}

function clearFile() {
  materialInput.value = "";
  showFilePreview(null);
}

function acceptFile(file) {
  const problem = validateFile(file);
  if (problem) {
    clearFile();
    status("generate-status", problem, true);
    toast(problem, "error");
    return false;
  }
  showFilePreview(file);
  status("generate-status");
  return true;
}

materialInput.addEventListener("change", () => {
  const file = materialInput.files[0];
  if (!file) {
    clearFile();
    return;
  }
  if (!acceptFile(file)) materialInput.value = "";
});

byId("file-remove").addEventListener("click", () => {
  clearFile();
  status("generate-status");
  byId("file-drop").focus();
});

const dropZone = byId("file-drop");

/* Uses DataTransfer so a dropped file lands in the real <input>, no matter the browser. */
function takeDroppedFiles(list) {
  if (!list || !list.length) return;
  try {
    const transfer = new DataTransfer();
    for (const file of list) transfer.items.add(file);
    materialInput.files = transfer.files;
    acceptFile(materialInput.files[0]);
  } catch (error) {
    const file = list[0];
    if (acceptFile(file)) status("generate-status", "Using “" + file.name + "” — click Generate quiz to continue.");
  }
}

dropZone.addEventListener("click", () => materialInput.click());
dropZone.addEventListener("keydown", event => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    materialInput.click();
  }
});
for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, event => {
    event.preventDefault();
    event.stopPropagation();
    dropZone.classList.add("is-over");
  });
}
dropZone.addEventListener("dragleave", event => {
  event.preventDefault();
  dropZone.classList.remove("is-over");
});
dropZone.addEventListener("drop", event => {
  event.preventDefault();
  event.stopPropagation();
  dropZone.classList.remove("is-over");
  takeDroppedFiles(event.dataTransfer?.files);
});
/* Keep the browser from opening a file that is dropped slightly outside the zone. */
for (const eventName of ["dragover", "drop"]) {
  window.addEventListener(eventName, event => {
    if (!byId("materials").hidden) event.preventDefault();
  });
}

generateForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = generateForm.querySelector("button.primary");
  const { topic, count, type } = generateForm.elements;
  const file = materialInput.files[0];
  const notes = notesField.value;
  const useFile = materialSource === "upload";
  byId("generated-link").hidden = true;
  if (useFile && !file) {
    status("generate-status", "Drop a file into the box, or switch to “Paste notes”.", true);
    return;
  }
  if (!useFile && !notes.trim()) {
    status("generate-status", "Paste your notes first, or switch to “Upload file”.", true);
    return;
  }
  if (useFile) {
    const problem = validateFile(file);
    if (problem) {
      status("generate-status", problem, true);
      return;
    }
  }
  button.disabled = true;
  button.textContent = "Generating…";
  status("generate-status", "Generating questions with Gemini…");
  try {
    const query = new URLSearchParams({
      topic: topic.value.trim(),
      count: count.value,
      type: type.value,
      filename: useFile ? file.name : ""
    });
    const result = await api("generate-material?" + query, post(useFile ? file : notes));
    status("generate-status", "Saved " + result.added + " new " + (result.added === 1 ? "question" : "questions")
      + " for " + result.topic + ".");
    toast("Added " + result.added + " question" + (result.added === 1 ? "" : "s") + " to “" + result.topic + "”.");
    const link = byId("generated-link");
    link.hidden = false;
    link.onclick = event => {
      event.preventDefault();
      practiceTopic(result.topic);
    };
    await refreshBank(result.topic);
  } catch (error) {
    status("generate-status", error.message, true);
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Generate quiz";
  }
});

/* ------------------------------------------------------------------ */
/* Practice quiz                                                       */
/* ------------------------------------------------------------------ */

practiceForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (quiz) return;
  const button = byId("start-practice");
  const topic = topicSelect.value;
  const seconds = Number(practiceForm.elements.mode.value);
  if (!topic || !TIMER_CHOICES.includes(seconds)) {
    status("practice-status", "Choose a topic and a timer, then start again.", true);
    return;
  }
  const limit = quickTopic === topic ? "5" : "0";
  quickTopic = null;
  button.disabled = true;
  status("practice-status", "Starting quiz…");
  try {
    const started = await api("practice", post(new URLSearchParams({ topic, seconds, limit })));
    quiz = { ...started, index: 0, end: Date.now() + started.seconds * 1000 };
    byId("quiz-card").hidden = false;
    byId("review-mistakes").hidden = true;
    byId("quit-quiz").hidden = false;
    status("practice-status");
    renderQuestion();
    tick();
    clearInterval(timer);
    if (started.seconds) timer = window.setInterval(tick, 250);
    byId("quiz-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    status("practice-status", error.message, true);
    toast(error.message, "error");
    button.disabled = false;
  }
});

function renderQuestion() {
  const question = quiz.questions[quiz.index];
  byId("quiz-step").textContent = "Question " + (quiz.index + 1) + " of " + quiz.questions.length
    + " · " + question.points + (question.points === 1 ? " mark" : " marks");
  byId("quiz-progress").max = quiz.questions.length;
  byId("quiz-progress").value = quiz.index + 1;
  byId("quiz-question").textContent = question.prompt;
  byId("quiz-question").focus();
  const options = byId("quiz-options");
  options.querySelectorAll("label").forEach(label => label.remove());
  options.hidden = !question.options;
  byId("quiz-typed").hidden = Boolean(question.options);
  const typed = answerForm.elements.typed;
  typed.required = !question.options;
  typed.disabled = Boolean(question.options);
  typed.value = "";
  question.options?.forEach((choice, index) => {
    const letter = "ABCD"[index];
    const label = element("label", "", "quiz-option");
    const input = element("input");
    Object.assign(input, { type: "radio", name: "choice", value: letter, required: true });
    label.append(input, element("span", letter + ". " + choice));
    options.append(label);
  });
  answerForm.hidden = false;
  byId("check-answer").hidden = false;
  byId("check-answer").disabled = false;
  byId("next-question").hidden = true;
  byId("retry-finish").hidden = true;
  byId("explain-answer").hidden = true;
  status("quiz-feedback");
}

/* Arrow keys move between the four answer choices, as in a native radio group. */
byId("quiz-options").addEventListener("keydown", event => {
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
  const inputs = [...byId("quiz-options").querySelectorAll("input")];
  if (!inputs.length) return;
  const index = inputs.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  const step = (event.key === "ArrowDown" || event.key === "ArrowRight") ? 1 : -1;
  const next = (index + step + inputs.length) % inputs.length;
  inputs[next].focus();
  inputs[next].checked = true;
});

function tick() {
  const timerNode = byId("quiz-timer");
  if (!quiz || !quiz.seconds) {
    timerNode.textContent = "Untimed";
    timerNode.className = "";
    return;
  }
  const remaining = Math.max(0, Math.ceil((quiz.end - Date.now()) / 1000));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const clock = (hours ? hours + ":" + String(minutes).padStart(2, "0") : String(minutes))
    + ":" + String(remaining % 60).padStart(2, "0");
  timerNode.textContent = "⏱ Time left " + clock;
  timerNode.className = remaining <= 60 ? "timer-warning" : "";
  if (remaining === 0 && !busy) {
    clearInterval(timer);
    timerNode.textContent = "⏱ Time is up!";
    finishTimedQuiz();
  }
}

byId("retry-finish").addEventListener("click", finishTimedQuiz);

async function finishTimedQuiz() {
  if (!quiz || busy) return;
  busy = true;
  byId("retry-finish").hidden = true;
  try {
    const result = await api("submit?" + new URLSearchParams({ quiz: quiz.id }), post());
    showResult(result);
  } catch (error) {
    status("quiz-feedback", error.message, true);
    byId("retry-finish").hidden = false;
  } finally {
    busy = false;
  }
}

answerForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!quiz || busy) return;
  const question = quiz.questions[quiz.index];
  const data = new FormData(answerForm);
  const answer = (data.get(question.options ? "choice" : "typed") || "").trim();
  if (!answer) {
    status("quiz-feedback", "Enter an answer before continuing.", true);
    return;
  }
  const button = byId("check-answer");
  busy = true;
  button.disabled = true;
  try {
    const query = new URLSearchParams({ quiz: quiz.id, index: quiz.index });
    const result = await api("answer?" + query, post(answer));
    if (result.id) {
      showResult(result);
    } else {
      byId("check-answer").hidden = true;
      byId("next-question").hidden = false;
      status("quiz-feedback", result.correct ? "✓ Correct!" : "✗ Not quite. The correct answer is highlighted below.", !result.correct);
      const expected = (result.expected || "").trim();
      const expectedLetter = /^[A-Da-d]/.test(expected) ? expected[0].toUpperCase() : null;
      document.querySelectorAll("#quiz-options .quiz-option").forEach(label => {
        const letter = label.querySelector("input").value.toUpperCase();
        label.classList.add("reviewed");
        label.querySelector("input").disabled = true;
        if (letter === expectedLetter) label.classList.add("correct");
        else if (!result.correct && letter === answer.toUpperCase()) label.classList.add("wrong");
        if (letter === answer.toUpperCase()) {
          label.dataset.chosen = "true";
          const marker = element("span", result.correct ? "Your answer ✓" : "Your answer", "chosen-marker");
          label.append(marker);
        }
      });
      if (!result.correct) {
        explainPrompt = mistakePrompt({ prompt: question.prompt, answer, expected: result.expected });
        byId("explain-answer").hidden = false;
      }
      byId("next-question").focus();
    }
  } catch (error) {
    status("quiz-feedback", error.message, true);
    toast(error.message, "error");
  } finally {
    busy = false;
    button.disabled = false;
  }
});

function resetQuiz() {
  clearInterval(timer);
  timer = undefined;
  quiz = null;
  answerForm.hidden = true;
  byId("retry-finish").hidden = true;
  byId("next-question").hidden = true;
  byId("explain-answer").hidden = true;
  byId("quit-quiz").hidden = true;
  byId("start-practice").disabled = !topicSelect.value;
}

function showResult(result) {
  resetQuiz();
  byId("quiz-step").textContent = result.topic;
  byId("quiz-timer").textContent = "";
  byId("quiz-progress").value = byId("quiz-progress").max;
  byId("quiz-question").textContent = result.score + " / " + result.total + " marks";
  status("quiz-feedback", "Quiz saved." + (result.mistakes.length ? " Review missed questions in your notebook." : " Every answer was correct."));
  byId("review-mistakes").hidden = !result.mistakes.length;
  byId("quit-quiz").hidden = false;
  toast("Quiz saved · " + result.score + "/" + result.total + " marks.");
  if (!byId("practice").hidden) byId("quiz-question").focus();
  refreshProgress().catch(error => status("app-status", error.message, true));
}

byId("next-question").addEventListener("click", () => {
  if (!quiz) return;
  quiz.index++;
  renderQuestion();
});

byId("quit-quiz").addEventListener("click", async () => {
  if (quiz && !window.confirm("Quit this quiz? Your progress in it will not be saved.")) return;
  const id = quiz?.id;
  resetQuiz();
  byId("quiz-card").hidden = true;
  status("practice-status", id ? "Quiz closed. Choose a topic and a timer to start again." : "");
  if (!id) return;
  try {
    await api("abandon?" + new URLSearchParams({ quiz: id }), post());
  } catch (error) {
    status("practice-status");
  }
});

/* ------------------------------------------------------------------ */
/* AI tutor                                                            */
/* ------------------------------------------------------------------ */

const backLabels = { practice: "← Back to Practice", mistakes: "← Back to Mistake Notebook", tutor: "" };

function updateTutorToolbar() {
  const back = byId("tutor-back");
  const label = backLabels[lastPage] || "";
  back.hidden = !label;
  back.textContent = label;
  back.setAttribute("aria-label", label ? label.replace("← ", "Back to ") : "Back");
  byId("tutor-clear").hidden = !tutorForm.elements.prompt.value.trim() && byId("tutor-answer").hidden;
}

function mistakePrompt(mistake) {
  return "Explain the correct answer and give a short study tip.\nQuestion: " + mistake.prompt
    + "\nMy answer: " + (mistake.answer || "Unanswered") + "\nCorrect answer: " + mistake.expected;
}

function openTutor(prompt, from) {
  lastPage = from || (currentPage && currentPage !== "tutor" ? currentPage : "");
  tutorForm.elements.prompt.value = String(prompt || "").slice(0, 3000);
  byId("tutor-answer").hidden = true;
  byId("tutor-answer").textContent = "";
  status("tutor-status");
  go("tutor");
  updateTutorToolbar();
  tutorForm.elements.prompt.focus();
}

byId("explain-answer").addEventListener("click", () => openTutor(explainPrompt, "practice"));

byId("tutor-link").addEventListener("click", () => {
  if (currentPage !== "tutor") lastPage = "";
  updateTutorToolbar();
});

byId("tutor-back").addEventListener("click", () => {
  const target = lastPage;
  lastPage = "";
  go(target === "mistakes" ? "mistakes" : "practice");
});

byId("tutor-clear").addEventListener("click", () => {
  tutorForm.reset();
  byId("tutor-answer").hidden = true;
  byId("tutor-answer").textContent = "";
  status("tutor-status");
  updateTutorToolbar();
  tutorForm.elements.prompt.focus();
});

tutorForm.elements.prompt.addEventListener("input", () => {
  byId("tutor-clear").hidden = !tutorForm.elements.prompt.value.trim() && byId("tutor-answer").hidden;
});

document.getElementById("tutor-suggestions").addEventListener("click", event => {
  const chip = event.target.closest("[data-suggest]");
  if (!chip) return;
  tutorForm.elements.prompt.value = chip.dataset.suggest;
  updateTutorToolbar();
  tutorForm.elements.prompt.focus();
});

tutorForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = tutorForm.querySelector("button.primary");
  const out = byId("tutor-answer");
  button.disabled = true;
  button.textContent = "Thinking…";
  out.hidden = true;
  status("tutor-status", "Asking the tutor…");
  try {
    const result = await api("ai", post(tutorForm.elements.prompt.value));
    out.textContent = result.answer;
    out.hidden = false;
    status("tutor-status");
    byId("tutor-clear").hidden = false;
    out.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    status("tutor-status", error.message, true);
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Ask tutor";
  }
});

/* ------------------------------------------------------------------ */
/* Keyboard shortcuts                                                  */
/* ------------------------------------------------------------------ */

document.addEventListener("keydown", event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (event.key === "/") {
    const search = currentPage === "materials" ? byId("bank-search")
      : currentPage === "mistakes" ? byId("mistake-search") : null;
    if (search) {
      event.preventDefault();
      search.focus();
      search.select();
    }
    return;
  }
  if (event.key === "?") {
    event.preventDefault();
    toast("Shortcuts: / to search · 1–6 to jump between pages · Esc to leave a quiz.", "ok");
  }
  if (event.key === "Escape" && quiz) {
    event.preventDefault();
    byId("quit-quiz").click();
  }
});

/* Number keys jump between pages when the user is not typing. */
document.addEventListener("keydown", event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  const index = Number(event.key) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= pages.length) return;
  go(pages[index].dataset.page);
});

/* ------------------------------------------------------------------ */
/* Startup                                                             */
/* ------------------------------------------------------------------ */

showFilePreview(null);
updateTutorToolbar();

fetch("/api/me").then(response => response.ok ? response.json() : null)
  .then(account => { if (account) return enterWorkspace(account); })
  .catch(() => status("auth-status", "The Java server is unavailable. Refresh to try again.", true));
