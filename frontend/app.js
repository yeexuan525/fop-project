"use strict";

const byId = id => document.getElementById(id);
const authForm = byId("auth-form");
const uploadForm = byId("material-upload-form");
const practiceForm = byId("practice-form");
const answerForm = byId("answer-form");
const tutorForm = byId("tutor-form");
const topicSelect = practiceForm.elements.topic;
const materialInput = byId("material-input");
const pages = [...document.querySelectorAll("[data-page]")];
const MAX_UPLOAD = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ["pdf", "docx", "pptx", "txt", "png", "jpg", "jpeg", "webp"];
const TIMER_CHOICES = [0, 900, 1800, 3600];
const FAVORITES_TOPIC = "__favorites__";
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
let favoriteIds = [];
let topicColors = {};
let bankTopic = "";
let bankQuery = "";
let bankSort = "id";
let mistakeTopic = "";
let mistakeQuery = "";
let mistakeSort = "newest";
let favoriteSort = "newest";
let selectedFile = null;
let materialData = { items: [], folders: [] };
let availableTopics = [];
let tutorRequest = 0;
let tutorAnswerText = "";
const newChatId = () => globalThis.crypto?.randomUUID?.()
  || "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const value = Math.floor(Math.random() * 16);
    return (char === "x" ? value : (value & 3) | 8).toString(16);
  });
let activeChatId = newChatId();
let currentTurns = [];
let tutorHistory = [];
let currentPage = "";
let scheduleEvents = [];
const localDateKey = date => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
let selectedCalendarDate = localDateKey(new Date());
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let editingEventId = "";
let reminderInterval = 0;

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

async function api(route, options) {
  let response;
  try { response = await fetch("/api/" + route, options); }
  catch { throw new Error("Can't reach the server. Is the Java app running? Try again once it is available."); }
  let contents;
  try { contents = await response.json(); } catch { contents = null; }
  const message = typeof contents?.error === "string" && contents.error.trim()
    ? contents.error : "Request failed (" + response.status + "). Please try again.";
  if (!response.ok) {
    if (response.status === 401 && user) {
      user = null;
      resetQuiz();
      byId("quiz-card").hidden = true;
      byId("workspace").hidden = true;
      byId("auth").hidden = false;
      document.querySelector(".skip-link").href = "#auth-title";
      document.title = "Sign in | Study Tutor";
      status("auth-status", message, true);
      authForm.elements.id.focus();
    }
    throw new Error(message);
  }
  if (contents === null || typeof contents !== "object") {
    throw new Error("The server returned an unreadable response. Please try again.");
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

function styleTopicPill(node, topic) {
  const color = topicColors[String(topic).toLowerCase()];
  if (color) node.style.setProperty("--topic-color", color);
  else node.style.removeProperty("--topic-color");
}

function showInlineDelete(container, message, onConfirm, onCancel = () => {}) {
  container.querySelector(":scope > .inline-confirm")?.remove();
  const panel = element("div", "", "inline-confirm");
  panel.append(element("span", message));
  const cancel = action("Cancel", () => { panel.remove(); onCancel(); }, "button ghost small-button");
  const confirm = action("Delete", async () => {
    confirm.disabled = true;
    cancel.disabled = true;
    try { await onConfirm(); panel.remove(); }
    catch (error) { confirm.disabled = false; cancel.disabled = false; toast(error.message, "error"); }
  }, "button mini-delete small-button");
  panel.append(cancel, confirm);
  container.append(panel);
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
  byId("theme-label").textContent = dark ? "Light mode" : "Dark mode";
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

const authSlides = [...document.querySelectorAll(".auth-slide")];
const authSlideDots = [...document.querySelectorAll(".showcase-dots button")];
let authSlideIndex = 0;
function showAuthSlide(index) {
  if (!authSlides.length) return;
  authSlideIndex = (index + authSlides.length) % authSlides.length;
  authSlides.forEach((slide, at) => {
    slide.classList.toggle("is-active", at === authSlideIndex);
    slide.setAttribute("aria-hidden", String(at !== authSlideIndex));
    authSlideDots[at]?.classList.toggle("is-active", at === authSlideIndex);
  });
}
byId("showcase-previous").addEventListener("click", () => showAuthSlide(authSlideIndex - 1));
byId("showcase-next").addEventListener("click", () => showAuthSlide(authSlideIndex + 1));
document.querySelectorAll("[data-showcase-slide]").forEach(button => button.addEventListener("click", () => {
  showAuthSlide(Number(button.dataset.showcaseSlide));
}));
window.setInterval(() => {
  if (byId("auth").hidden || authSlides.length < 2 || document.querySelector(".auth-showcase").matches(":hover, :focus-within")) return;
  showAuthSlide(authSlideIndex + 1);
}, 5200);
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
  dashboard: "",
  schedule: "Plan study time and track exams",
  materials: "Turn material into practice",
  practice: "Test what you know",
  history: "Every attempt you have saved",
  mistakes: "Fix the questions you missed",
  favorites: "Review questions you saved",
  tutor: "Ask anything about your coursework"
};

const pageTitles = {
  dashboard: "Overview", schedule: "Calendar", materials: "Learning materials", practice: "Practice quiz",
  history: "Quiz history", mistakes: "Mistake notebook", favorites: "Favorites", tutor: "AI tutor"
};

function pageName(page) { return pageTitles[page.dataset.page] || "Study workspace"; }

function focusPageHeading() {
  const heading = byId(currentPage)?.querySelector(".page-heading h1");
  heading?.focus({ preventScroll: true });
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
  currentPage = page.dataset.page;
  document.title = pageName(page) + " | Study Tutor";
  updateScrollButtons();
  if (scroll && user) {
    window.scrollTo({ top: 0, behavior: "instant" });
    focusPageHeading();
  }
  // Only scroll the horizontal nav rail; scrollIntoView would move the whole page.
  if (window.matchMedia("(max-width: 760px)").matches) {
    const nav = page.parentElement;
    nav.scrollLeft = page.offsetLeft - nav.offsetLeft - (nav.clientWidth - page.offsetWidth) / 2;
  }
}

function go(page) {
  if (!user || !pageTitles[page]) return;
  if (location.hash !== "#" + page) history.pushState(null, "", "#" + page);
  setPage(true);
}

window.addEventListener("hashchange", () => { if (user) setPage(true); });
window.addEventListener("popstate", () => { if (user) setPage(true); });

for (const heading of document.querySelectorAll(".page-heading h1, #auth-title")) heading.tabIndex = -1;
document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  if (user) focusPageHeading();
  else byId("auth-title").focus();
});

document.addEventListener("click", event => {
  const link = event.target.closest("a[href^='#']");
  if (link && pageTitles[link.hash.slice(1)]) {
    event.preventDefault();
    go(link.hash.slice(1));
  }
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
    byId("forgot-password").hidden = signup;
    byId("reset-form").hidden = true;
    authForm.hidden = false;
    status("auth-status");
    authForm.elements.id.focus();
  });
});

document.querySelectorAll("[data-password-toggle]").forEach(button => {
  button.addEventListener("click", () => {
    const input = document.querySelector('[name="' + button.dataset.passwordToggle + '"]');
    const showing = input.type === "password";
    input.type = showing ? "text" : "password";
    button.setAttribute("aria-label", showing ? "Hide password" : "Show password");
    button.setAttribute("aria-pressed", String(showing));
    input.focus();
  });
});

byId("forgot-password").addEventListener("click", () => {
  authForm.hidden = true;
  byId("reset-form").hidden = false;
  byId("reset-form").elements.email.value = authForm.elements.id.value.trim();
  byId("auth-title").textContent = "Reset your password";
  byId("auth-description").textContent = "Get a code by email, then choose a new password.";
  byId("reset-form").elements.email.focus();
});

byId("reset-back").addEventListener("click", () => {
  byId("reset-form").reset();
  byId("reset-fields").hidden = true;
  byId("reset-form").hidden = true;
  authForm.hidden = false;
  byId("auth-title").textContent = "Welcome back";
  byId("auth-description").textContent = "Sign in to your study workspace.";
  status("reset-status");
});

byId("send-reset-code").addEventListener("click", async () => {
  const form = byId("reset-form");
  const email = form.elements.email.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    status("reset-status", "Enter the Gmail address linked to your account.", true);
    form.elements.email.focus();
    return;
  }
  const button = byId("send-reset-code");
  button.disabled = true;
  status("reset-status", "Sending your reset code…");
  try {
    const result = await api("reset-request", post(new URLSearchParams({ email })));
    byId("reset-fields").hidden = false;
    status("reset-status", result.message);
    form.elements.code.focus();
  } catch (error) { status("reset-status", error.message, true); }
  finally { button.disabled = false; }
});

byId("reset-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const { email, code, newPassword } = form.elements;
  if (!/^\d{6}$/.test(code.value.trim()) || newPassword.value.length < 8) {
    status("reset-status", "Enter the 6-digit code and a new password with at least 8 characters.", true);
    return;
  }
  const button = form.querySelector("button.primary");
  button.disabled = true;
  try {
    await api("reset-password", post(new URLSearchParams({ email: email.value.trim(), code: code.value.trim(), password: newPassword.value })));
    status("reset-status", "Password updated. You can now sign in.");
    byId("reset-fields").hidden = true;
    newPassword.value = "";
  } catch (error) { status("reset-status", error.message, true); }
  finally { button.disabled = false; }
});

authForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (byId("auth-submit").disabled) return;
  const { id, pw, name } = authForm.elements;
  const signup = authMode === "signup";
  const invalid = !id.value.trim() ? [id, "Enter your email or user ID."]
    : !pw.value ? [pw, "Enter your password."]
    : signup && !name.value.trim() ? [name, "Enter a display name."]
    : signup && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id.value.trim()) ? [id, "Enter a valid email address."]
    : signup && pw.value.length < 8 ? [pw, "Use a password with at least 8 characters."] : null;
  if (invalid) {
    status("auth-status", invalid[1], true);
    invalid[0].focus();
    return;
  }
  byId("auth-submit").disabled = true;
  status("auth-status");
  try {
    const account = await api(authMode, post(new URLSearchParams({ id: id.value.trim(), pw: pw.value, name: name.value.trim() })));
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
  loadTopicColors();
  byId("profile-name").textContent = user.name;
  setAvatar(user.avatar, user.name);
  byId("greeting").textContent = "Welcome, " + user.name;
  byId("auth").hidden = true;
  byId("workspace").hidden = false;
  document.querySelector(".skip-link").href = "#main";
  setPage(false);
  window.scrollTo({ top: 0, behavior: "instant" });
  document.activeElement?.blur?.();
  try {
    await Promise.all([refreshBank(), refreshProgress(), refreshMaterials(), refreshTutorHistory(), refreshSchedule()]);
    await refreshFavorites();
  } catch (error) {
    status("app-status", error.message, true);
  }
}

/** Shows the saved profile picture or the learner's initial when no picture exists. */
function setAvatar(dataUrl, name = user?.name || "") {
  const avatar = byId("avatar");
  avatar.textContent = dataUrl ? "" : (Array.from(name.trim())[0]?.toUpperCase() || "?");
  avatar.style.backgroundImage = dataUrl ? "url(\"" + dataUrl + "\")" : "";
  avatar.classList.toggle("has-photo", Boolean(dataUrl));
}

byId("signout").addEventListener("click", async () => {
  try {
    await api("logout", post());
    location.replace(location.pathname);
  } catch (error) {
    status("app-status", error.message, true);
  }
});

byId("change-avatar").addEventListener("click", () => byId("avatar-file").click());
byId("avatar-file").addEventListener("change", async event => {
  const file = event.currentTarget.files[0];
  event.currentTarget.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 512 * 1024) {
    toast("Choose a PNG, JPG or WebP image no larger than 512 KB.", "error");
    return;
  }
  try {
    user = await api("avatar", { method: "POST", body: file, headers: { "Content-Type": file.type } });
    setAvatar(user.avatar, user.name);
    toast("Profile photo updated.");
  } catch (error) { toast(error.message, "error"); }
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
  const topicPill = element("span", item.topic, "pill topic-title");
  styleTopicPill(topicPill, item.topic);
  const badge = element("span",
    (isMcq ? "MCQ" : "Fill-in-the-Blank") + " · " + item.points + (item.points === 1 ? " mark" : " marks"),
    "badge " + (isMcq ? "badge-mcq" : "badge-fill"));
  top.append(topicPill, badge);
  card.append(top, element("p", item.prompt, "bank-prompt"));
  if (isMcq) {
    card.append(element("p", item.options.map((text, index) => "ABCD"[index] + ". " + text).join("   "), "bank-options"));
  }

  const actions = element("div", "", "bank-actions");
  const remove = action("Delete", () => showInlineDelete(card, "Delete this question?", async () => {
      const result = await api("delete?" + new URLSearchParams({ id: item.id }), post());
      const removed = result.removed;
      toast("Question deleted.", "ok", {
        actionLabel: "Undo",
        onAction: async () => {
          if (!removed?.line) return;
          try {
            await api("restore", post(removed.line));
            toast("Question restored.", "ok");
            await refreshBank();
            await refreshFavorites();
            await refreshProgress();
          } catch (error) {
            toast(error.message, "error");
          }
        }
      });
      await refreshBank();
      await refreshFavorites();
      await refreshProgress();
    }), "button mini-delete");
  const favoriteButton = action(isFavorite(item.id) ? "★ Saved" : "☆ Save question", () => toggleFavorite(item.id),
    "button favorite-toggle" + (isFavorite(item.id) ? " is-favorite" : ""));
  actions.append(favoriteButton,
    remove, action("Practice this topic", () => practiceTopic(item.topic)));
  card.append(actions);
  return card;
}

async function refreshBank(preferred = topicSelect.value) {
  bankQuestions = await api("questions");
  const topics = new Map();
  for (const item of bankQuestions) topics.set(item.topic.toLowerCase(), item.topic);
  const topicNames = [...topics.values()].sort((a, b) => a.localeCompare(b));
  availableTopics = topicNames;
  const suggestions = byId("topic-suggestions");
  suggestions.replaceChildren();
  for (const topic of topicNames) suggestions.append(element("option", "", ""));
  [...suggestions.children].forEach((option, index) => { option.value = topicNames[index]; });

  fillTopicColorSelect();

  topicSelect.replaceChildren();
  for (const topic of topicNames) {
    const option = element("option", topic);
    option.value = topic;
    topicSelect.append(option);
  }
  if (!topicNames.length) {
    const empty = element("option", "No quiz topics yet");
    empty.value = "";
    topicSelect.append(empty);
  } else {
    topicSelect.value = topics.get(String(preferred || "").toLowerCase()) || topicNames[0];
  }
  const favoriteOption = element("option", "☆ My favorite questions");
  favoriteOption.value = FAVORITES_TOPIC;
  favoriteOption.disabled = favoriteIds.length === 0;
  topicSelect.append(favoriteOption);

  fillTopicFilter(byId("bank-topic-filter"), topicNames, "All topics", bankTopic);
  if (!topicNames.some(topic => topic.toLowerCase() === bankTopic.toLowerCase())) bankTopic = "";
  renderBank();
  renderPracticeTopicBrowser();

  byId("start-practice").disabled = !topicNames.length || Boolean(quiz);
}

function isFavorite(id) { return favoriteIds.some(value => value.toLowerCase() === id.toLowerCase()); }

function fillTopicColorSelect() {
  const select = byId("topic-color-topic");
  const previous = select.value;
  const topics = [...new Set([...(availableTopics || []), ...(materialData?.items || []).map(item => item.topic).filter(Boolean)])]
    .sort((a, b) => a.localeCompare(b));
  select.replaceChildren();
  for (const topic of topics) {
    const option = element("option", topic);
    option.value = topic;
    select.append(option);
  }
  select.value = topics.find(topic => topic.toLowerCase() === previous.toLowerCase()) || topics[0] || "";
  byId("topic-name-input").value = select.value;
  const color = topicColors[select.value.toLowerCase()] || "#254fc8";
  byId("topic-color-value").value = color;
  byId("topic-color-value").disabled = !topics.length;
  byId("topic-color-preview").style.setProperty("--topic-color", color);
}

function loadTopicColors() {
  try {
    const saved = JSON.parse(localStorage.getItem("study-tutor-topic-colors:" + user.id) || "{}");
    topicColors = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  }
  catch { topicColors = {}; }
}

byId("topic-color-topic").addEventListener("change", event => {
  const color = topicColors[event.currentTarget.value.toLowerCase()] || "#254fc8";
  byId("topic-color-value").value = color;
  byId("topic-color-preview").style.setProperty("--topic-color", color);
  byId("topic-name-input").value = event.currentTarget.value;
});

byId("topic-rename-form").addEventListener("submit", async event => {
  event.preventDefault();
  const oldName = byId("topic-color-topic").value;
  const newName = byId("topic-name-input").value.trim();
  const button = event.currentTarget.querySelector("button");
  if (!oldName) { status("topic-rename-status", "Upload or create a topic first.", true); return; }
  if (!newName || newName.length > 100) { status("topic-rename-status", "Enter a topic name up to 100 characters.", true); return; }
  if (newName === oldName) { status("topic-rename-status", "Enter a different topic name."); return; }
  button.disabled = true;
  try {
    const result = await api("topic-update?" + new URLSearchParams({ name: oldName }),
      post(new URLSearchParams({ newName })));
    const oldColor = topicColors[oldName.toLowerCase()];
    delete topicColors[oldName.toLowerCase()];
    if (oldColor) topicColors[newName.toLowerCase()] = oldColor;
    try { localStorage.setItem("study-tutor-topic-colors:" + user.id, JSON.stringify(topicColors)); }
    catch { /* topic color remains available for this visit */ }
    await refreshBank();
    await refreshMaterials();
    await refreshProgress();
    await refreshFavorites();
    byId("topic-color-topic").value = result.newName;
    byId("topic-color-topic").dispatchEvent(new Event("change", { bubbles: true }));
    status("topic-rename-status", "Topic renamed.");
    toast("Topic renamed.");
  } catch (error) { status("topic-rename-status", error.message, true); }
  finally { button.disabled = false; }
});

byId("topic-color-value").addEventListener("input", () => {
  const topic = byId("topic-color-topic").value;
  if (!topic) return;
  topicColors[topic.toLowerCase()] = byId("topic-color-value").value;
  byId("topic-color-preview").style.setProperty("--topic-color", byId("topic-color-value").value);
  try { localStorage.setItem("study-tutor-topic-colors:" + user.id, JSON.stringify(topicColors)); }
  catch { toast("Color changed for this visit, but your browser could not remember it.", "error"); }
  renderBank();
  renderPracticeTopicBrowser();
  renderMaterials(materialData);
});

byId("topic-color-value").addEventListener("change", () => {
  renderPracticeTopicBrowser();
  refreshFavorites();
  renderMistakes();
});

async function refreshMaterials() {
  const result = await api("materials");
  materialData = result;
  renderMaterials(result);
}

/* ------------------------------------------------------------------ */
/* Calendar and local reminders                                       */
/* ------------------------------------------------------------------ */

async function refreshSchedule() {
  const result = await api("schedule");
  scheduleEvents = Array.isArray(result.events) ? result.events : [];
  if (!byId("schedule-form").elements.date.value) byId("schedule-form").elements.date.value = selectedCalendarDate;
  renderCalendar();
  renderSelectedDay();
  renderUpcomingExam();
  checkScheduleReminders();
  clearInterval(reminderInterval);
  reminderInterval = window.setInterval(checkScheduleReminders, 30_000);
}

function eventsOn(date) {
  return scheduleEvents.filter(item => item.date === date).sort((a, b) => a.time.localeCompare(b.time));
}

function renderCalendar() {
  byId("calendar-month-title").textContent = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(calendarMonth);
  const grid = byId("calendar-grid");
  grid.replaceChildren();
  const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  for (let index = 0; index < 42; index++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const key = localDateKey(date);
    const dayEvents = eventsOn(key);
    const button = element("button", "", "calendar-day");
    button.type = "button";
    button.dataset.date = key;
    button.setAttribute("role", "gridcell");
    button.setAttribute("aria-label", new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(date)
      + (dayEvents.length ? ", " + dayEvents.length + " event" + (dayEvents.length === 1 ? "" : "s") : ""));
    if (date.getMonth() !== calendarMonth.getMonth()) button.classList.add("outside-month");
    if (key === localDateKey(new Date())) button.classList.add("is-today");
    if (key === selectedCalendarDate) button.classList.add("is-selected");
    const number = element("span", String(date.getDate()), "calendar-day-number");
    button.append(number);
    const eventDots = element("span", "", "calendar-day-events");
    for (const item of dayEvents.slice(0, 2)) {
      eventDots.append(element("span", item.title, "calendar-event-chip " + (item.type === "exam" ? "exam-chip" : "study-chip")));
    }
    if (dayEvents.length > 2) eventDots.append(element("span", "+" + (dayEvents.length - 2) + " more", "calendar-more"));
    button.append(eventDots);
    button.addEventListener("click", () => {
      selectedCalendarDate = key;
      byId("schedule-form").elements.date.value = key;
      renderCalendar();
      renderSelectedDay();
    });
    grid.append(button);
  }
}

function renderSelectedDay() {
  const date = new Date(selectedCalendarDate + "T12:00:00");
  byId("schedule-selected-date").textContent = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(date);
  const host = byId("schedule-day-events");
  host.replaceChildren();
  const items = eventsOn(selectedCalendarDate);
  if (!items.length) {
    host.append(element("p", "No events planned for this day yet.", "muted"));
    return;
  }
  for (const item of items) {
    const card = element("article", "", "schedule-event-card " + (item.type === "exam" ? "event-exam" : "event-study"));
    const heading = element("div", "", "schedule-event-heading");
    heading.append(element("span", item.type === "exam" ? "EXAM" : "STUDY", "event-kind"),
      element("time", item.time, "schedule-event-time"));
    card.append(heading, element("h3", item.title));
    if (item.notes) card.append(element("p", item.notes, "muted"));
    const actions = element("div", "", "inline schedule-event-actions");
    actions.append(action("Edit", () => editScheduleEvent(item), "button ghost small-button"));
    actions.append(action("Delete", async () => {
      if (!window.confirm("Delete this calendar event?")) return;
      try {
        const result = await api("schedule-delete?" + new URLSearchParams({ id: item.id }), post());
        scheduleEvents = result.events || [];
        renderCalendar(); renderSelectedDay(); renderUpcomingExam();
        toast("Event deleted.");
      } catch (error) { status("schedule-status", error.message, true); }
    }, "button ghost small-button"));
    card.append(actions);
    host.append(card);
  }
}

function renderUpcomingExam() {
  const now = Date.now();
  const next = scheduleEvents.filter(item => item.type === "exam" && new Date(item.date + "T" + item.time).getTime() >= now)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const host = byId("upcoming-exam");
  host.replaceChildren();
  if (!next) {
    byId("upcoming-exam-copy").textContent = "Add an exam to your calendar to see it here.";
    return;
  }
  const date = new Date(next.date + "T" + next.time);
  byId("upcoming-exam-copy").textContent = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" }).format(date);
  host.append(element("strong", next.title, "upcoming-exam-title"));
  if (next.notes) host.append(element("p", next.notes, "muted small"));
}

function editScheduleEvent(item) {
  editingEventId = item.id;
  const form = byId("schedule-form");
  form.elements.title.value = item.title;
  form.elements.notes.value = item.notes;
  form.elements.date.value = item.date;
  form.elements.time.value = item.time;
  form.elements.type.value = item.type;
  form.elements.reminder.value = String(item.reminderMinutes);
  byId("schedule-form-title").textContent = "Edit event";
  byId("schedule-save").textContent = "Save changes";
  byId("schedule-cancel-edit").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
  form.elements.title.focus();
}

function resetScheduleForm() {
  editingEventId = "";
  const form = byId("schedule-form");
  form.reset();
  form.elements.date.value = selectedCalendarDate;
  form.elements.time.value = "09:00";
  byId("schedule-form-title").textContent = "Add an event";
  byId("schedule-save").textContent = "Add to calendar";
  byId("schedule-cancel-edit").hidden = true;
}

function checkScheduleReminders() {
  if (!user) return;
  const now = Date.now();
  let shown;
  try { shown = new Set(JSON.parse(localStorage.getItem("study-tutor-reminders:" + user.id) || "[]")); }
  catch { shown = new Set(); }
  for (const item of scheduleEvents) {
    const eventTime = new Date(item.date + "T" + item.time).getTime();
    const reminderTime = eventTime - Number(item.reminderMinutes || 0) * 60_000;
    if (now < reminderTime || now > eventTime + 5 * 60_000 || shown.has(item.id)) continue;
    const title = item.type === "exam" ? "Exam reminder" : "Study reminder";
    const body = item.title + " · " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(eventTime));
    if ("Notification" in window && Notification.permission === "granted") {
      const notification = new Notification(title, { body, tag: "study-event-" + item.id });
      notification.onclick = () => { window.focus(); go("schedule"); };
    } else toast(title + ": " + item.title, "ok");
    shown.add(item.id);
  }
  try { localStorage.setItem("study-tutor-reminders:" + user.id, JSON.stringify([...shown])); } catch { /* Reminder still appeared this visit. */ }
}

byId("calendar-previous").addEventListener("click", () => { calendarMonth.setMonth(calendarMonth.getMonth() - 1); renderCalendar(); });
byId("calendar-next").addEventListener("click", () => { calendarMonth.setMonth(calendarMonth.getMonth() + 1); renderCalendar(); });
byId("calendar-today").addEventListener("click", () => {
  selectedCalendarDate = localDateKey(new Date()); calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  byId("schedule-form").elements.date.value = selectedCalendarDate; renderCalendar(); renderSelectedDay();
});
byId("add-day-event").addEventListener("click", () => {
  resetScheduleForm(); byId("schedule-form").elements.date.value = selectedCalendarDate;
  byId("schedule-form").scrollIntoView({ behavior: "smooth", block: "center" });
  byId("schedule-form").elements.title.focus();
});
byId("open-calendar").addEventListener("click", () => go("schedule"));
byId("schedule-cancel-edit").addEventListener("click", resetScheduleForm);
byId("schedule-form").elements.date.addEventListener("change", event => {
  selectedCalendarDate = event.currentTarget.value || localDateKey(new Date());
  const chosen = new Date(selectedCalendarDate + "T12:00:00");
  calendarMonth = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
  renderCalendar(); renderSelectedDay();
});
byId("schedule-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const wasEditing = Boolean(editingEventId);
  const values = new URLSearchParams({ title: form.elements.title.value.trim(), notes: form.elements.notes.value.trim(),
    date: form.elements.date.value, time: form.elements.time.value, type: form.elements.type.value,
    reminder: form.elements.reminder.value });
  try {
    const route = editingEventId ? "schedule-update?" + new URLSearchParams({ id: editingEventId }) : "schedule-create";
    const result = await api(route, post(values));
    scheduleEvents = result.events || [];
    selectedCalendarDate = form.elements.date.value;
    const chosen = new Date(selectedCalendarDate + "T12:00:00"); calendarMonth = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
    resetScheduleForm(); renderCalendar(); renderSelectedDay(); renderUpcomingExam();
    status("schedule-status", wasEditing ? "Event updated." : "Event added.");
    toast("Calendar updated.");
  } catch (error) { status("schedule-status", error.message, true); }
});
byId("enable-reminders").addEventListener("click", async () => {
  if (!("Notification" in window)) { status("calendar-reminder-status", "This browser does not support notifications.", true); return; }
  const permission = await Notification.requestPermission();
  status("calendar-reminder-status", permission === "granted"
    ? "Reminders are enabled while this website is open."
    : "Notifications were not enabled. You can still see reminders here while the website is open.", permission !== "granted");
  checkScheduleReminders();
});

function renderPracticeTopicBrowser() {
  const host = byId("practice-topic-browser");
  if (!host) return;
  const previousOpen = new Map([...host.querySelectorAll("details")].map(folder => [folder.dataset.folder, folder.open]));
  host.replaceChildren();
  const groups = new Map();
  for (const item of materialData.items || []) {
    const topic = availableTopics.find(value => value.toLowerCase() === String(item.topic).toLowerCase());
    if (!topic) continue;
    const folder = item.folder || "Unsorted";
    if (!groups.has(folder)) groups.set(folder, []);
    if (!groups.get(folder).some(value => value.toLowerCase() === topic.toLowerCase())) groups.get(folder).push(topic);
  }
  for (const data of materialData.folders || []) {
    const name = typeof data === "string" ? data : data.name;
    if (!groups.has(name)) groups.set(name, []);
  }
  const placed = new Set([...groups.values()].flat().map(topic => topic.toLowerCase()));
  const other = availableTopics.filter(topic => !placed.has(topic.toLowerCase()));
  if (other.length) groups.set("Other topics", other);
  if (!groups.size) {
    host.append(element("p", "Topics will appear here after you create your first quiz.", "muted small"));
    return;
  }
  for (const [name, topics] of groups) {
    const section = element("details", "", "practice-folder");
    section.dataset.folder = name;
    section.open = previousOpen.has(name) ? previousOpen.get(name) : false;
    section.append(element("summary", name + " · " + topics.length + (topics.length === 1 ? " topic" : " topics")));
    const links = element("div", "", "practice-topic-links");
    for (const topic of topics.sort((a, b) => a.localeCompare(b))) {
      const choose = action(topic, () => {
        topicSelect.value = topic;
        byId("practice-topic-status").textContent = "Selected topic: " + topic;
        byId("start-practice").disabled = Boolean(quiz);
        for (const button of host.querySelectorAll("[data-practice-topic]")) {
          button.setAttribute("aria-pressed", String(button.dataset.practiceTopic === topic));
        }
      }, "practice-topic-button");
      choose.dataset.practiceTopic = topic;
      choose.setAttribute("aria-pressed", String(topicSelect.value === topic));
      styleTopicPill(choose, topic);
      links.append(choose);
    }
    section.append(links);
    host.append(section);
  }
}

function renderMaterials(data) {
  materialData = data || { items: [], folders: [] };
  fillTopicColorSelect();
  const host = byId("material-folders");
  const expandedFolders = new Map([...host.querySelectorAll("details")].map(folder => [folder.dataset.folder, folder.open]));
  host.replaceChildren();
  const folders = Array.isArray(data.folders) ? data.folders : [];
  const items = Array.isArray(data.items) ? data.items : [];
  const folderSelect = byId("upload-folder-select");
  const selectedFolder = folderSelect.value;
  folderSelect.replaceChildren();
  for (const entry of folders) {
    const folderName = typeof entry === "string" ? entry : entry.name;
    const option = element("option", folderName);
    option.value = folderName;
    folderSelect.append(option);
  }
  if (!folders.length) {
    const option = element("option", "Others");
    option.value = "Others";
    folderSelect.append(option);
  }
  if ([...folderSelect.options].some(option => option.value === selectedFolder)) folderSelect.value = selectedFolder;
  if (!folders.length) {
    host.append(element("p", "Your uploaded files will appear here.", "muted filter-empty"));
    renderPracticeTopicBrowser();
    return;
  }
  for (const folderData of folders) {
    const name = typeof folderData === "string" ? folderData : folderData.name;
    const color = typeof folderData === "string" ? "#e9efff" : folderData.color;
    const folder = element("details", "", "material-folder");
    folder.open = expandedFolders.has(name) ? expandedFolders.get(name) : false;
    folder.dataset.folder = name;
    folder.style.setProperty("--folder-color", color || "#e9efff");
    const heading = element("summary", "", "material-folder-summary");
    const folderName = element("span", name, "material-folder-name");
    const folderActions = element("span", "", "material-folder-actions");
    const colorInput = element("input");
    colorInput.type = "color"; colorInput.value = color || "#e9efff";
    colorInput.setAttribute("aria-label", "Change " + name + " folder color");
    colorInput.title = "Choose folder color";
    const colorLabel = element("label", "Color", "folder-color-control");
    colorLabel.append(colorInput);
    colorLabel.addEventListener("click", event => event.stopPropagation());
    colorInput.addEventListener("click", event => event.stopPropagation());
    colorInput.addEventListener("change", () => saveFolder(name, name, colorInput.value, folder));
    let editInput = null;
    const rename = action("✎", async () => {
      if (!editInput) {
        editInput = element("input", "", "folder-name-edit");
        editInput.value = name;
        editInput.setAttribute("aria-label", "Folder title");
        editInput.addEventListener("click", event => event.stopPropagation());
        editInput.addEventListener("keydown", event => {
          if (event.key === "Enter") { event.preventDefault(); rename.click(); }
          if (event.key === "Escape") {
            event.stopPropagation();
            editInput.replaceWith(folderName);
            editInput = null;
            rename.textContent = "✎";
            rename.title = "Rename folder";
            rename.setAttribute("aria-label", "Rename " + name + " folder");
          }
        });
        folderName.replaceWith(editInput);
        rename.textContent = "Save";
        rename.title = "Save folder title";
        rename.setAttribute("aria-label", "Save folder title");
        editInput.focus();
        editInput.select();
        return;
      }
      const updated = editInput.value.trim();
      if (!updated) { editInput.focus(); toast("Enter a folder title.", "error"); return; }
      await saveFolder(name, updated, colorInput.value, folder);
    }, "folder-icon-button folder-rename");
    rename.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
    rename.title = "Rename folder"; rename.setAttribute("aria-label", "Rename " + name + " folder");
    rename.hidden = name.toLowerCase() === "others";
    const removeFolder = action("×", () => {
      const count = items.filter(item => item.folder === name).length;
      const message = count ? "Delete this folder? Its " + count + " material" + (count === 1 ? " will" : "s will") + " be moved to Others." : "Delete this empty folder?";
      folder.open = true;
      showInlineDelete(folder, message, async () => {
        const result = await api("folder-delete?" + new URLSearchParams({ name }), post());
        renderMaterials(result);
        toast(count ? "Folder deleted. Its materials are in Others." : "Folder deleted.");
      });
    }, "folder-icon-button folder-remove");
    removeFolder.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
    removeFolder.title = "Delete folder"; removeFolder.setAttribute("aria-label", "Delete " + name + " folder");
    removeFolder.hidden = name.toLowerCase() === "unsorted" || name.toLowerCase() === "others";
    folderActions.append(colorLabel, rename, removeFolder);
    heading.append(folderName, element("span", "Drop materials here", "muted small"), folderActions);
    folder.append(heading);
    const contents = element("div", "", "material-folder-contents");
    const inFolder = items.filter(item => item.folder === name);
    for (const item of inFolder) {
      const card = element("article", "", "material-item");
      card.draggable = true;
      card.dataset.id = item.id;
      if (item.topic) {
        const topicLabel = element("span", "Topic · " + item.topic, "material-topic-label");
        topicLabel.style.setProperty("--topic-color", topicColors[item.topic.toLowerCase()] || color || "#e9efff");
        card.append(topicLabel);
      }
      card.append(element("strong", item.title));
      if (item.questions > 0) card.append(element("span", item.questions + " generated question" + (item.questions === 1 ? "" : "s"), "muted"));
      const remove = action("Delete", () => {
        showInlineDelete(card, "Delete this file and all quiz questions created from it?", async () => {
          await api("material-delete?" + new URLSearchParams({ id: item.id }), post());
          await Promise.all([refreshMaterials(), refreshBank(), refreshProgress()]);
          await refreshFavorites();
          toast("Material and its questions deleted.");
        });
      }, "button mini-delete");
      card.append(remove);
      card.addEventListener("dragstart", event => {
        event.dataTransfer.setData("text/plain", item.id);
        event.dataTransfer.effectAllowed = "move";
      });
      contents.append(card);
    }
    folder.addEventListener("dragover", event => { event.preventDefault(); folder.classList.add("is-over"); });
    folder.addEventListener("dragleave", event => {
      if (!folder.contains(event.relatedTarget)) folder.classList.remove("is-over");
    });
    folder.addEventListener("drop", async event => {
      event.preventDefault();
      folder.classList.remove("is-over");
      const id = event.dataTransfer.getData("text/plain");
      if (!id || inFolder.some(item => item.id === id)) return;
      try {
        await api("material-folder?" + new URLSearchParams({ id }), post(new URLSearchParams({ folder: name })));
        await refreshMaterials();
        toast("Moved material to " + name + ".");
      } catch (error) { toast(error.message, "error"); }
    });
    folder.append(contents);
    host.append(folder);
  }
  renderPracticeTopicBrowser();
}

async function saveFolder(name, newName, color, folder) {
  folder.style.setProperty("--folder-color", color);
  try {
    const result = await api("folder-update?" + new URLSearchParams({ name }), post(new URLSearchParams({ newName, color })));
    renderMaterials(result);
    toast(newName === name ? "Folder color updated." : "Folder renamed.");
  } catch (error) { toast(error.message, "error"); }
}

byId("folder-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = form.elements.name.value.trim();
  if (!name) { status("materials-status", "Enter a folder name.", true); return; }
  try {
    const result = await api("folder-create", post(new URLSearchParams({ name })));
    form.reset();
    renderMaterials(result);
    status("materials-status", "Folder created.");
  } catch (error) { status("materials-status", error.message, true); }
});

async function refreshFavorites() {
  const result = await api("favorites");
  favoriteIds = Array.isArray(result.ids) ? result.ids.map(String) : [];
  const list = byId("favorite-list");
  list.replaceChildren();
  const saved = bankQuestions.filter(item => isFavorite(item.id));
  if (favoriteSort === "mcq" || favoriteSort === "fill") {
    saved.sort((a, b) => (Number(Array.isArray(b.options)) - Number(Array.isArray(a.options)))
      * (favoriteSort === "mcq" ? 1 : -1));
  } else saved.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
  for (const item of saved) list.append(bankCard(item));
  const count = list.children.length;
  status("favorites-status", count ? count + " saved question" + (count === 1 ? "" : "s") : "No favorites yet. Save one while reviewing or practicing.");
  byId("practice-favorites").disabled = !favoriteIds.length || Boolean(quiz);
  const favoriteOption = topicSelect.querySelector('option[value="' + FAVORITES_TOPIC + '"]');
  if (favoriteOption) favoriteOption.disabled = !favoriteIds.length;
  const selectedFavorites = topicSelect.value === FAVORITES_TOPIC;
  byId("start-practice").disabled = (selectedFavorites ? !favoriteIds.length : !bankQuestions.length) || Boolean(quiz);
}

async function toggleFavorite(id) {
  try {
    const result = await api((isFavorite(id) ? "unfavorite" : "favorite") + "?" + new URLSearchParams({ id }), post());
    favoriteIds = result.ids.map(String);
    renderBank();
    await refreshFavorites();
    const currentQuestion = quiz?.questions[quiz.index];
    if (currentQuestion?.id === id) {
      byId("quiz-favorite").textContent = isFavorite(id) ? "★" : "☆";
      byId("quiz-favorite").setAttribute("aria-pressed", String(isFavorite(id)));
      byId("quiz-favorite").setAttribute("aria-label", isFavorite(id) ? "Remove question from Favorites" : "Save question to Favorites");
    }
    toast(isFavorite(id) ? "Question saved to Favorites." : "Question removed from Favorites.");
  } catch (error) { toast(error.message, "error"); }
}

byId("quiz-favorite").addEventListener("click", () => {
  const question = quiz?.questions[quiz.index];
  if (question) toggleFavorite(question.id);
});

byId("practice-favorites").addEventListener("click", () => {
  topicSelect.value = FAVORITES_TOPIC;
  go("practice");
});

byId("favorite-sort").addEventListener("change", event => {
  favoriteSort = event.currentTarget.value;
  refreshFavorites();
});

practiceForm.elements.mode.addEventListener("change", event => {
  byId("custom-time-wrap").hidden = event.currentTarget.value !== "custom";
});

for (const field of [practiceForm.elements.customMinutes]) {
  field.addEventListener("input", () => {
    const wholeNumber = field.value.replace(/\D/g, "");
    if (wholeNumber !== field.value) field.value = wholeNumber;
  });
}

topicSelect.addEventListener("change", () => {
  byId("practice-topic-status").textContent = topicSelect.value === FAVORITES_TOPIC
    ? "Selected: your saved favorite questions."
    : "Selected topic: " + (topicSelect.value || "choose a topic in a folder below");
  renderPracticeTopicBrowser();
});

function visibleBankQuestions() {
  let visible = bankQuestions;
  if (bankTopic) visible = visible.filter(item => item.topic.toLowerCase() === bankTopic.toLowerCase());
  const query = bankQuery.trim().toLowerCase();
  if (query) {
    visible = visible.filter(item => item.prompt.toLowerCase().includes(query)
      || item.topic.toLowerCase().includes(query));
  }
  const sorted = [...visible];
  const byNaturalId = (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" });
  if (bankSort === "topic") sorted.sort((a, b) => a.topic.localeCompare(b.topic) || byNaturalId(a, b));
  else if (bankSort === "type") sorted.sort((a, b) => Number(Boolean(b.options)) - Number(Boolean(a.options)) || byNaturalId(a, b));
  else sorted.sort((a, b) => byNaturalId(b, a));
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

function mistakeCard(mistake, topic) {
  const card = element("article", "", "mistake-card");
  const top = element("div", "", "mistake-top");
  const topicPill = element("span", topic, "pill topic-title");
  styleTopicPill(topicPill, topic);
  const sourceQuestion = bankQuestions.find(question => question.prompt === mistake.prompt);
  top.append(topicPill, element("span", Array.isArray(sourceQuestion?.options) ? "MCQ" : "Fill-in-the-Blank", "badge " + (Array.isArray(sourceQuestion?.options) ? "badge-mcq" : "badge-fill")));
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
    action("Explain with AI tutor", () => openTutor(mistakePrompt(mistake))),
    action("Practice this topic", () => practiceTopic(topic)));
  card.append(actions);
  return card;
}

function allMistakeEntries() {
  const all = [];
  for (const attempt of Array.isArray(progress?.history) ? progress.history : []) {
    if (!attempt || !Array.isArray(attempt.mistakes)) continue;
    for (const mistake of attempt.mistakes) {
      if (!mistake || typeof mistake !== "object") continue;
      all.push({
        mistake: { prompt: String(mistake.prompt ?? "Question unavailable"),
          answer: String(mistake.answer ?? ""), expected: String(mistake.expected ?? "") },
        topic: String(attempt.topic || "Unknown topic")
      });
    }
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
  const ordered = [...visible];
  if (mistakeSort === "mcq" || mistakeSort === "fill") {
    ordered.sort((a, b) => {
      const aMcq = Array.isArray(bankQuestions.find(question => question.prompt === a.mistake.prompt)?.options);
      const bMcq = Array.isArray(bankQuestions.find(question => question.prompt === b.mistake.prompt)?.options);
      return (Number(bMcq) - Number(aMcq)) * (mistakeSort === "mcq" ? 1 : -1);
    });
  }
  for (const item of ordered) list.append(mistakeCard(item.mistake, item.topic));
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

byId("mistake-sort").addEventListener("change", event => {
  mistakeSort = event.currentTarget.value;
  renderMistakes();
});

function attemptReviewCard(attempt) {
  const card = element("article", "", "attempt-card");
  const row = element("div", "", "attempt-card-row");
  const details = element("details", "", "attempt-review-details");
  const summary = element("summary", "", "attempt-summary");
  summary.append(element("strong", attempt.topic),
    element("span", attempt.score + " / " + attempt.total + " correct", "attempt-score"),
    element("span", "Review answers", "muted small"));
  details.append(summary);
  const reviewList = element("div", "", "attempt-review-list");
  const reviews = Array.isArray(attempt.reviews) ? attempt.reviews : [];
  for (const review of reviews) {
    const entry = element("article", "", "attempt-review-entry " + (review.correct ? "is-correct" : "is-wrong"));
    entry.append(element("span", review.correct ? "Correct" : "Review", "attempt-answer-status"),
      element("strong", review.prompt));
    const answers = element("div", "", "attempt-answer-pair");
    answers.append(element("p", "Your answer: " + (review.answer || "Not answered")),
      element("p", "Correct answer: " + (review.expected || "Not recorded")));
    entry.append(answers);
    reviewList.append(entry);
  }
  if (reviews.length < Number(attempt.total)) {
    reviewList.append(element("p", reviews.length
      ? "This older attempt only saved its missed answers. New attempts include every answer."
      : "Answer-by-answer review is available for new attempts; this older attempt saved its score only.", "muted small"));
  }
  details.append(reviewList);
  const controls = element("div", "", "attempt-delete-controls");
  const remove = action("🗑", () => { remove.hidden = true; approve.hidden = false; cancel.hidden = false; },
    "button ghost icon-button attempt-delete");
  remove.setAttribute("aria-label", "Delete this attempt");
  remove.title = "Delete this attempt";
  const approve = action("✓", async () => {
    approve.disabled = true;
    try {
      await api("attempt-delete?" + new URLSearchParams({ id: attempt.id }), post());
      await refreshProgress();
      toast("Attempt deleted.");
    } catch (error) { toast(error.message, "error"); approve.disabled = false; }
  }, "button ghost icon-button attempt-delete-confirm");
  approve.hidden = true;
  approve.setAttribute("aria-label", "Confirm deletion");
  approve.title = "Confirm deletion";
  const cancel = action("×", () => { remove.hidden = false; approve.hidden = true; cancel.hidden = true; },
    "button ghost icon-button attempt-delete-cancel");
  cancel.hidden = true;
  cancel.setAttribute("aria-label", "Cancel deletion");
  cancel.title = "Cancel deletion";
  controls.append(remove, approve, cancel);
  row.append(details, controls);
  card.append(row);
  return card;
}

function achievementDefinitions(data) {
  const attempts = data.history || [];
  const scoreByTopic = new Map();
  let comeback = false;
  for (const attempt of attempts) {
    const key = String(attempt.topic).toLowerCase();
    const percent = attempt.total ? Math.round(100 * attempt.score / attempt.total) : 0;
    if (scoreByTopic.has(key) && scoreByTopic.get(key) - percent >= 20) comeback = true;
    else if (!scoreByTopic.has(key)) scoreByTopic.set(key, percent);
  }

  const missed = new Set();
  const fixed = new Set();
  for (const attempt of [...attempts].reverse()) {
    for (const review of attempt.reviews || []) {
      const key = String(attempt.topic).toLowerCase() + "\n" + String(review.prompt).toLowerCase();
      if (review.correct) {
        if (missed.has(key)) fixed.add(key);
      } else missed.add(key);
    }
  }

  return [
    { group: "activity", title: "First quiz", detail: "Complete your first quiz", earned: data.attemptCount >= 1, points: 10, icon: "✦" },
    { group: "results", title: "Perfect score", detail: "Earn full marks on a quiz", earned: data.perfectCount >= 1, points: 20, icon: "★" },
    { group: "topics", title: "Topic explorer", detail: "Practice three different topics", earned: data.topics.length >= 3, points: 15, icon: "⌖" },
    { group: "activity", title: "Practice regular", detail: "Complete five quizzes", earned: data.attemptCount >= 5, points: 15, icon: "◷" },
    { group: "activity", title: "Dedicated learner", detail: "Complete ten quizzes", earned: data.attemptCount >= 10, points: 25, icon: "◆" },
    { group: "topics", title: "Topic collector", detail: "Practice five different topics", earned: data.topics.length >= 5, points: 20, icon: "▦" },
    { group: "results", title: "Perfectionist", detail: "Earn five perfect scores", earned: data.perfectCount >= 5, points: 30, icon: "✧" },
    { group: "results", title: "Accuracy ace", detail: "Reach 80% accuracy after answering ten questions", earned: data.answeredCount >= 10 && data.accuracy >= 80, points: 25, icon: "✓" },
    { group: "growth", title: "Comeback learner", detail: "Improve a topic score by 20 percentage points", earned: comeback, points: 20, icon: "↗" },
    { group: "growth", title: "Mistake fixer", detail: "Correct three questions you previously missed", earned: fixed.size >= 3, points: 20, icon: "↻" }
  ];
}

function renderAchievementRewards(data) {
  const definitions = achievementDefinitions(data);
  const points = definitions.reduce((total, item) => total + (item.earned ? item.points : 0), 0);
  byId("achievement-points").textContent = points;
  const host = byId("achievements");
  host.replaceChildren();
  const categories = [
    { id: "activity", title: "Quiz activity" },
    { id: "results", title: "Scores & accuracy" },
    { id: "topics", title: "Topic exploration" },
    { id: "growth", title: "Growth & review" }
  ];
  for (const category of categories) {
    const items = definitions.filter(item => item.group === category.id);
    const earnedCount = items.filter(item => item.earned).length;
    const section = element("section", "", "achievement-group");
    const heading = element("div", "", "achievement-group-heading");
    heading.append(element("h3", category.title), element("span", earnedCount + " / " + items.length + " earned", "muted small"));
    const cards = element("div", "", "achievement-group-cards");
    for (const item of items) {
      const badge = element("article", "", "achievement");
      badge.dataset.earned = String(item.earned);
      badge.append(element("span", item.icon, "achievement-icon"), element("strong", item.title),
        element("p", item.earned ? "Earned · +" + item.points + " XP" : item.detail, "muted"));
      cards.append(badge);
    }
    section.append(heading, cards);
    host.append(section);
  }

  const rewardThemes = [
    { id: "default", label: "Default", points: 0 },
    { id: "ocean", label: "Ocean", points: 40 },
    { id: "violet", label: "Violet", points: 90 },
    { id: "coral", label: "Coral", points: 140 },
    { id: "forest", label: "Forest", points: 180 }
  ];
  const select = byId("reward-theme");
  const saved = (() => { try { return localStorage.getItem("study-tutor-reward-theme:" + user.id) || "default"; } catch { return "default"; } })();
  select.replaceChildren();
  for (const theme of rewardThemes) {
    const option = element("option", theme.label + (theme.points ? " · " + theme.points + " XP" : ""));
    option.value = theme.id;
    option.disabled = points < theme.points;
    select.append(option);
  }
  select.value = rewardThemes.some(item => item.id === saved && points >= item.points) ? saved : "default";
  byId("reward-status").textContent = points >= 180 ? "All profile themes are unlocked!" : "Earn " + Math.max(0, rewardThemes.find(item => item.points > points)?.points - points || 0) + " more XP to unlock the next profile theme.";
  document.documentElement.dataset.rewardTheme = select.value;
}

byId("apply-reward-theme").addEventListener("click", () => {
  const option = byId("reward-theme").selectedOptions[0];
  if (!option || option.disabled) { toast("Earn more study points to unlock that theme.", "error"); return; }
  document.documentElement.dataset.rewardTheme = byId("reward-theme").value;
  try { localStorage.setItem("study-tutor-reward-theme:" + user.id, byId("reward-theme").value); }
  catch { /* The chosen theme remains active for this visit. */ }
  toast("Profile theme updated.");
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
  byId("focus-title").textContent = focus ? "Continue: " + focus.name : "Ready for your next exam?";
  byId("focus-copy").textContent = focus
    ? "Pick up where you left off with a short practice session."
    : "Take a practice quiz to see which topics to revise first.";
  byId("quick-review").textContent = "Continue";

  for (const attempt of progress.history) {
    history.append(attemptReviewCard(attempt));
  }
  if (!history.children.length) history.append(element("p", "Your completed attempts will appear here.", "muted"));
  renderMistakes();

  renderAchievementRewards(progress);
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

function validateFile(file) {
  if (!file) return "";
  const extension = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "ppt") return "This is an older .ppt file. In PowerPoint, use File > Save As > PowerPoint Presentation (.pptx), or export it as PDF, then upload the new file.";
  if (!file.size) return "That file is empty. Choose a file containing your study material.";
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return "Unsupported file type" + (extension ? " (." + extension + ")" : "") + ". Upload a PDF, DOCX, PPTX, TXT, PNG, JPG or WebP file.";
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
  selectedFile = null;
  materialInput.value = "";
  showFilePreview(null);
}

function acceptFile(file) {
  const problem = validateFile(file);
  if (problem) {
    clearFile();
    status("upload-status", problem, true);
    toast(problem, "error");
    return false;
  }
  selectedFile = file;
  showFilePreview(file);
  status("upload-status", "Ready to upload: " + file.name);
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
  status("upload-status");
  byId("file-drop").focus();
});

const dropZone = byId("file-drop");

/* The retained File is the upload source even when a browser cannot assign input.files. */
function takeDroppedFiles(list) {
  if (!list || !list.length) return;
  if (list.length !== 1) {
    status("upload-status", "Upload one file at a time. Your current selection has not changed.", true);
    return;
  }
  if (!acceptFile(list[0])) return;
  try {
    const transfer = new DataTransfer();
    transfer.items.add(selectedFile);
    materialInput.files = transfer.files;
  } catch { /* selectedFile still supplies the exact file bytes on submit. */ }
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

const backToTop = byId("back-to-top");
const chatToBottom = byId("chat-to-bottom");
function updateScrollButtons() {
  backToTop.hidden = window.scrollY < 400;
  const nearBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 120;
  chatToBottom.hidden = currentPage !== "tutor" || nearBottom;
}
window.addEventListener("scroll", updateScrollButtons, { passive: true });
backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
chatToBottom.addEventListener("click", () => tutorForm.scrollIntoView({ behavior: "smooth", block: "end" }));

uploadForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = uploadForm.querySelector("button.primary");
  if (button.disabled) return;
  const file = selectedFile;
  if (!file) {
    status("upload-status", "Choose a file to upload first.", true);
    dropZone.focus(); return;
  }
  const problem = validateFile(file);
  if (problem) { status("upload-status", problem, true); return; }
  button.disabled = true;
  button.textContent = "Saving...";
  status("upload-status", "Saving your material...");
  try {
    const topic = byId("upload-topic").value.trim();
    const folder = topic ? byId("upload-folder-select").value : "Others";
    const query = new URLSearchParams({ filename: file.name, folder, topic });
    await api("material-upload?" + query, post(file));
    status("upload-status", "Material saved to your folder.");
    toast("Material saved.");
    clearFile();
    byId("upload-topic").value = "";
    byId("upload-folder-select").value = "Others";
    await refreshMaterials();
  } catch (error) {
    status("upload-status", error.message, true);
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Save material";
  }
});

const generateForm = byId("generate-form");
generateForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = byId("generate-submit");
  const { topic, count, type, material, notes } = generateForm.elements;
  const file = material.files[0];
  if (file && notes.value.trim()) {
    status("generate-status", "Choose a file or paste notes, then submit one source at a time.", true);
    return;
  }
  if (!file && !notes.value.trim()) {
    status("generate-status", "Choose a DOCX, PPTX or TXT file, or paste notes first.", true);
    return;
  }
  if (file && file.size > 10 * 1024 * 1024) {
    status("generate-status", "Choose a file no larger than 10 MB.", true);
    return;
  }
  if (file && !/\.(docx|pptx|txt)$/i.test(file.name)) {
    status("generate-status", "Quiz generation accepts DOCX, PPTX and TXT. Paste text extracted from PDF or images.", true);
    return;
  }
  button.disabled = true;
  status("generate-status", "Generating questions with ILMU AI…");
  try {
    const query = new URLSearchParams({
      topic: topic.value.trim(),
      count: count.value,
      type: type.value,
      filename: file?.name || ""
    });
    const result = await api("generate-material?" + query, post(file || notes.value));
    status("generate-status", "Added " + result.added + " questions to " + result.topic + ".");
    await Promise.all([refreshBank(result.topic), refreshMaterials(), refreshProgress()]);
    toast("Quiz questions generated.");
  } catch (error) {
    status("generate-status", error.message, true);
    toast(error.message, "error");
  } finally {
    button.disabled = false;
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
  const mode = practiceForm.elements.mode.value;
  const customMinutes = Number(practiceForm.elements.customMinutes.value);
  const seconds = mode === "custom" ? customMinutes * 60 : Number(mode);
  if (!topic || (!TIMER_CHOICES.includes(seconds) && mode !== "custom")
      || (mode === "custom" && (!Number.isInteger(customMinutes) || customMinutes < 1 || customMinutes > 60))) {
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
    byId("quit-quiz").textContent = "Quit quiz";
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
  byId("next-question").textContent = "Next question";
  byId("retry-finish").hidden = true;
  byId("explain-answer").hidden = true;
  byId("quiz-favorite").hidden = true;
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
      return;
    }
    byId("check-answer").hidden = true;
    byId("next-question").hidden = false;
    byId("quiz-favorite").hidden = false;
    byId("quiz-favorite").textContent = isFavorite(question.id) ? "★" : "☆";
    byId("quiz-favorite").setAttribute("aria-pressed", String(isFavorite(question.id)));
    byId("quiz-favorite").setAttribute("aria-label", isFavorite(question.id) ? "Remove question from Favorites" : "Save question to Favorites");
    status("quiz-feedback", (result.correct ? "Correct! " : "Not quite. ") + result.explanation, !result.correct);
    byId("next-question").textContent = result.finished ? "Finish quiz" : "Next question";
    answerForm.elements.typed.disabled = true;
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
  byId("quiz-favorite").hidden = true;
  byId("quit-quiz").hidden = true;
  byId("start-practice").disabled = !topicSelect.value;
}

function showResult(result) {
  resetQuiz();
  byId("quiz-step").textContent = result.topic;
  byId("quiz-timer").textContent = "";
  byId("quiz-progress").value = byId("quiz-progress").max;
  byId("quiz-question").textContent = result.score + " / " + result.total + " marks";
  const hasMistakes = Array.isArray(result.mistakes) && result.mistakes.length > 0;
  status("quiz-feedback", "Quiz saved." + (hasMistakes ? " Review missed questions in your notebook." : " Every answer was correct."));
  byId("review-mistakes").hidden = !hasMistakes;
  byId("quit-quiz").hidden = false;
  byId("quit-quiz").textContent = "Close";
  toast("Quiz saved · " + result.score + "/" + result.total + " marks.");
  if (!byId("practice").hidden) byId("quiz-question").focus();
  refreshProgress().catch(error => status("app-status", error.message, true));
}

byId("next-question").addEventListener("click", () => {
  if (!quiz) return;
  if (quiz.index === quiz.questions.length - 1 || (quiz.seconds && Date.now() >= quiz.end)) {
    finishTimedQuiz();
    return;
  }
  quiz.index++;
  renderQuestion();
});

byId("quit-quiz").addEventListener("click", async () => {
  const id = quiz?.id;
  resetQuiz();
  byId("quiz-card").hidden = true;
  status("practice-status");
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

function mistakePrompt(mistake = {}) {
  return "Explain the correct answer and give a short study tip.\nQuestion: " + (mistake.prompt || "Question unavailable")
    + "\nMy answer: " + (mistake.answer || "Unanswered")
    + "\nCorrect answer: " + (mistake.expected || "Not recorded; work it out from the question and explain your reasoning.");
}

function resetTutorResponse() {
  tutorRequest++;
  tutorAnswerText = "";
  activeChatId = newChatId();
  currentTurns = [];
  byId("tutor-answer").replaceChildren();
  byId("tutor-answer").hidden = true;
  byId("tutor-empty").hidden = false;
  byId("tutor-loading").hidden = true;
  byId("tutor-copy").hidden = true;
  document.querySelector(".tutor-response").setAttribute("aria-busy", "false");
  const button = tutorForm.querySelector("button.primary");
  button.disabled = false;
  button.textContent = "Ask tutor";
  renderTutorConversation();
  refreshTutorHistory().catch(() => {});
}

// Render a small Markdown subset as DOM text, never interpreting AI output as HTML.
function appendTutorInline(node, text) {
  const tokens = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let start = 0;
  for (const match of text.matchAll(tokens)) {
    node.append(document.createTextNode(text.slice(start, match.index)));
    const code = match[0].startsWith("`");
    node.append(element(code ? "code" : "strong", match[0].slice(code ? 1 : 2, code ? -1 : -2)));
    start = match.index + match[0].length;
  }
  node.append(document.createTextNode(text.slice(start)));
}

function renderTutorAnswer(text, host = byId("tutor-answer")) {
  host.replaceChildren();
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let paragraph = [], list = null;
  const flush = () => {
    if (paragraph.length) {
      const p = element("p");
      appendTutorInline(p, paragraph.join("\n"));
      host.append(p); paragraph = [];
    }
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith("```")) {
      flush();
      const block = element("div", "", "tutor-code");
      block.append(element("div", line.slice(3).trim() || "Example", "tutor-code-label"));
      const code = [];
      while (++i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i]);
      const pre = element("pre");
      pre.tabIndex = 0;
      pre.setAttribute("aria-label", "Code example");
      pre.append(element("code", code.join("\n"))); block.append(pre); host.append(block);
    } else if (/^#{1,6}\s+/.test(line)) {
      flush(); const level = line.match(/^#+/)[0].length;
      const heading = element(level <= 3 ? "h3" : "h4");
      appendTutorInline(heading, line.replace(/^#{1,6}\s+/, "")); host.append(heading);
    } else if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      flush(); const wrapper = element("div", "", "tutor-table-wrap");
      wrapper.tabIndex = 0; wrapper.setAttribute("aria-label", "Comparison table");
      const table = element("table");
      const cells = value => value.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
      const header = element("thead"), row = element("tr");
      for (const text of cells(line)) { const th = element("th"); th.scope = "col"; appendTutorInline(th, text); row.append(th); }
      header.append(row); table.append(header); const body = element("tbody"); i++;
      while (i + 1 < lines.length && lines[i + 1].includes("|") && lines[i + 1].trim()) {
        const tr = element("tr");
        for (const text of cells(lines[++i])) { const td = element("td"); appendTutorInline(td, text); tr.append(td); }
        body.append(tr);
      }
      table.append(body); wrapper.append(table); host.append(wrapper);
    } else if (/^([-*+]\s+|\d+[.)]\s+)/.test(line)) {
      if (paragraph.length) flush();
      const ordered = /^\d/.test(line), tag = ordered ? "ol" : "ul";
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = element(tag);
        if (ordered) list.start = Number(line.match(/^\d+/)[0]);
        host.append(list);
      }
      const li = element("li"); appendTutorInline(li, line.replace(/^([-*+]\s+|\d+[.)]\s+)/, "")); list.append(li);
    } else if (/^>\s?/.test(line)) {
      flush(); const quote = element("blockquote"); appendTutorInline(quote, line.replace(/^>\s?/, "")); host.append(quote);
    } else if (!line || /^([-*_])\1{2,}$/.test(line)) flush();
    else { list = null; paragraph.push(line); }
  }
  flush();
}

function renderTutorConversation() {
  const host = byId("chat-transcript");
  host.replaceChildren();
  byId("tutor-empty").hidden = currentTurns.length > 0;
  for (const turn of currentTurns) {
    const row = element("article", "", "chat-turn");
    const question = element("div", "", "chat-question");
    question.append(element("span", "You", "chat-label"), document.createTextNode(turn.question));
    row.append(question);
    if (turn.answer) {
      const reply = element("div", "", "chat-reply");
      renderTutorAnswer(turn.answer, reply);
      reply.prepend(element("span", "AI tutor", "chat-label"));
      row.append(reply);
    }
    host.append(row);
  }
  window.requestAnimationFrame(updateScrollButtons);
}

function chatTitle(turns) {
  const first = turns[0]?.question || "New conversation";
  const summary = first.replace(/^(please\s+|can you\s+|could you\s+|explain\s+|what is\s+|how do I\s+)/i, "").trim();
  return (summary || first).split(/\s+/).slice(0, 7).join(" ").replace(/[?.!]+$/, "");
}

function loadTutorChat(chatId) {
  activeChatId = chatId;
  currentTurns = tutorHistory.filter(turn => turn.chat === chatId)
    .map(turn => ({ question: turn.question, answer: turn.answer }));
  tutorForm.querySelector("button.primary").textContent = currentTurns.length ? "Ask a follow-up" : "Ask tutor";
  tutorForm.elements.prompt.value = "";
  status("tutor-status");
  renderTutorConversation();
}

async function refreshTutorHistory() {
  const result = await api("ai-history");
  tutorHistory = Array.isArray(result.turns) ? result.turns : [];
  const host = byId("chat-history-list");
  host.replaceChildren();
  const chatIds = [];
  for (const turn of tutorHistory) if (!chatIds.includes(turn.chat)) chatIds.push(turn.chat);
  chatIds.sort((a, b) => Math.max(...tutorHistory.filter(turn => turn.chat === b).map(turn => turn.time))
    - Math.max(...tutorHistory.filter(turn => turn.chat === a).map(turn => turn.time)));
  byId("tutor-history-open").textContent = "Search chats (" + chatIds.length + ")";
  if (!chatIds.length) {
    host.append(element("p", "Your conversations will appear here after you ask the tutor something.", "muted chat-history-empty"));
    return;
  }
  for (const id of chatIds) {
    const turns = tutorHistory.filter(turn => turn.chat === id);
    const last = turns[turns.length - 1];
    const title = chatTitle(turns);
    const row = element("article", "", "chat-history-item");
    row.dataset.search = (title + " " + turns.map(turn => turn.question + " " + turn.answer).join(" ")).toLowerCase();
    const open = element("button", "", "chat-history-open");
    open.type = "button";
    open.append(element("strong", title), element("span", turns.length + " messages - " + new Date(last.time).toLocaleDateString(), "muted small"));
    open.addEventListener("click", () => { loadTutorChat(id); closeChatHistory(); });
    const remove = action("🗑", () => {
      remove.hidden = true;
      confirmDelete.hidden = false;
      cancel.hidden = false;
      open.disabled = true;
    }, "button ghost icon-button chat-history-delete");
    remove.setAttribute("aria-label", "Delete chat");
    remove.title = "Delete chat";
    const confirmDelete = action("✓", async () => {
      try {
        await api("ai-chat-delete?" + new URLSearchParams({ chat: id }), post());
        if (activeChatId === id) {
          activeChatId = newChatId();
          currentTurns = [];
          tutorForm.reset();
          tutorForm.querySelector("button.primary").textContent = "Ask tutor";
          status("tutor-status");
          renderTutorConversation();
        }
        await refreshTutorHistory();
        toast("Chat deleted.");
      } catch (error) { toast(error.message, "error"); }
    }, "button ghost icon-button chat-history-confirm");
    confirmDelete.hidden = true;
    confirmDelete.setAttribute("aria-label", "Confirm chat deletion");
    confirmDelete.title = "Confirm deletion";
    const cancel = action("×", () => {
      remove.hidden = false;
      confirmDelete.hidden = true;
      cancel.hidden = true;
      open.disabled = false;
    }, "button ghost icon-button chat-history-cancel");
    cancel.hidden = true;
    cancel.setAttribute("aria-label", "Cancel chat deletion");
    cancel.title = "Cancel deletion";
    const deleteActions = element("span", "", "chat-history-icon-actions");
    deleteActions.append(remove, confirmDelete, cancel);
    row.append(open, deleteActions);
    host.append(row);
  }
  filterChatHistory();
}

function filterChatHistory() {
  const query = byId("chat-history-search").value.trim().toLowerCase();
  for (const row of byId("chat-history-list").querySelectorAll(".chat-history-item")) {
    row.hidden = !row.dataset.search.includes(query);
  }
}

function openChatHistory() {
  byId("chat-history-dialog").hidden = false;
  byId("chat-history-search").value = "";
  filterChatHistory();
  byId("chat-history-search").focus();
}

function closeChatHistory() {
  byId("chat-history-dialog").hidden = true;
  byId("tutor-history-open").focus();
}

byId("tutor-history-open").addEventListener("click", openChatHistory);
byId("tutor-history-close").addEventListener("click", closeChatHistory);
byId("chat-history-search").addEventListener("input", filterChatHistory);
byId("chat-history-dialog").addEventListener("click", event => {
  if (event.target === byId("chat-history-dialog")) closeChatHistory();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !byId("chat-history-dialog").hidden) closeChatHistory();
});

byId("tutor-new-chat").addEventListener("click", () => {
  activeChatId = newChatId();
  currentTurns = [];
  tutorForm.reset();
  tutorForm.querySelector("button.primary").textContent = "Ask tutor";
  status("tutor-status");
  renderTutorConversation();
  refreshTutorHistory().catch(() => {});
  tutorForm.elements.prompt.focus();
});

function openTutor(prompt) {
  tutorForm.elements.prompt.value = String(prompt || "").slice(0, 3000);
  resetTutorResponse();
  status("tutor-status");
  go("tutor");
  tutorForm.elements.prompt.focus();
}

byId("explain-answer").addEventListener("click", () => openTutor(explainPrompt));


document.getElementById("tutor-suggestions").addEventListener("click", event => {
  const chip = event.target.closest("[data-suggest]");
  if (!chip) return;
  tutorForm.elements.prompt.value = chip.dataset.suggest;
  tutorForm.elements.prompt.focus();
});

tutorForm.addEventListener("submit", async event => {
  event.preventDefault();
  const prompt = tutorForm.elements.prompt.value.trim();
  if (!prompt) return;
  const button = tutorForm.querySelector("button.primary");
  const historyButton = byId("tutor-history-open");
  const newChatButton = byId("tutor-new-chat");
  button.disabled = true;
  historyButton.disabled = true;
  newChatButton.disabled = true;
  button.textContent = "Thinking…";
  currentTurns.push({ question: prompt, answer: "" });
  renderTutorConversation();
  byId("tutor-loading").hidden = false;
  document.querySelector(".tutor-response").setAttribute("aria-busy", "true");
  status("tutor-status", "Asking the tutor…");
  try {
    const result = await api("chat?" + new URLSearchParams({ chat: activeChatId }), post(prompt));
    byId("tutor-loading").hidden = true;
    document.querySelector(".tutor-response").setAttribute("aria-busy", "false");
    currentTurns[currentTurns.length - 1].answer = result.answer;
    tutorForm.elements.prompt.value = "";
    renderTutorConversation();
    status("tutor-status", result.historySaved ? "Ask a follow-up whenever you need another explanation." : "Reply received, but chat history could not be saved.", !result.historySaved);
    await refreshTutorHistory().catch(() => {});
    byId("chat-transcript").lastElementChild?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    byId("tutor-loading").hidden = true;
    document.querySelector(".tutor-response").setAttribute("aria-busy", "false");
    currentTurns.pop();
    tutorForm.elements.prompt.value = prompt;
    renderTutorConversation();
    status("tutor-status", error.message, true);
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    historyButton.disabled = false;
    newChatButton.disabled = false;
    button.textContent = "Ask a follow-up";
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
    toast("Shortcuts: / to search · 1–" + pages.length + " to jump between pages · Esc to leave a quiz.", "ok");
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

fetch("/api/me").then(response => response.ok ? response.json() : null)
  .then(account => { if (account) return enterWorkspace(account); })
  .catch(() => status("auth-status", "The Java server is unavailable. Refresh to try again.", true));
