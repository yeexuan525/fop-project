"use strict";

const byId = id => document.getElementById(id);
let sessionAiCredentials = null;
const authForm = byId("auth-form");
const uploadForm = byId("material-upload-form");
const practiceForm = byId("practice-form");
const answerForm = byId("answer-form");
const tutorForm = byId("tutor-form");
const topicSelect = practiceForm.elements.topic;
const selectedPracticeTopics = new Set();
const materialInput = byId("material-input");
const pages = [...document.querySelectorAll("[data-page]")];
const workspace = byId("workspace");
const sidebarToggle = byId("sidebar-toggle");
const sidebar = document.querySelector(".sidebar");
let sidebarPinnedOpen = true;
function setSidebarCollapsed(collapsed, persist = true) {
  workspace.classList.toggle("is-sidebar-collapsed", collapsed);
  sidebarToggle.setAttribute("aria-pressed", String(collapsed));
  sidebarToggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Minimize sidebar");
  sidebarToggle.title = collapsed ? "Expand sidebar" : "Minimize sidebar";
  if (persist) {
    try { localStorage.setItem("scoreup-sidebar-collapsed", String(collapsed)); } catch { /* preference lasts for this visit */ }
  }
}
try {
  sidebarPinnedOpen = localStorage.getItem("scoreup-sidebar-collapsed") !== "true";
  setSidebarCollapsed(!sidebarPinnedOpen, false);
} catch { sidebarPinnedOpen = true; setSidebarCollapsed(false, false); }
sidebar.addEventListener("pointerenter", () => {
  if (!sidebarPinnedOpen) setSidebarCollapsed(false, false);
});
sidebar.addEventListener("pointerleave", () => {
  if (!sidebarPinnedOpen) setSidebarCollapsed(true, false);
});
sidebarToggle.addEventListener("click", () => {
  if (!sidebarPinnedOpen) {
    sidebarPinnedOpen = true;
    setSidebarCollapsed(false);
  } else {
    sidebarPinnedOpen = false;
    setSidebarCollapsed(true);
  }
});
let studySegmentStarted = 0;
let studyTrackInterval = 0;
let dailyStudyRefreshInterval = 0;
let petCountdownInterval = 0;
let petActiveTickAt = 0;
const MAX_ACTIVE_TICK_GAP_SECONDS = 10;
const MAX_STUDY_TRACK_GAP_SECONDS = 15;
const MAX_UPLOAD = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ["pdf", "docx", "ppt", "pptx", "txt", "png", "jpg", "jpeg", "webp"];
const TIMER_CHOICES = [0, 900, 1800, 3600];
const FAVORITES_TOPIC = "__favorites__";
const THEME_KEY = "study-tutor-theme";

let authMode = "login";
let user;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    advancePetActiveTime(Date.now(), true);
    petActiveTickAt = 0;
    stopStudyTimeTracking();
    return;
  }
  petActiveTickAt = user ? Date.now() : 0;
  if (user) startStudyTimeTracking();
});
window.addEventListener("pagehide", () => {
  if (!user) return;
  advancePetActiveTime(Date.now(), true);
  petActiveTickAt = 0;
  stopStudyTimeTracking();
});
window.addEventListener("pageshow", () => {
  petActiveTickAt = user && !document.hidden ? Date.now() : 0;
  if (user && !document.hidden) startStudyTimeTracking();
});
let progress;
let achievementsReady = false;
let quiz;
let quickTopic;
let timer;
let busy = false;
let explainPrompt = "";
let bankQuestions = [];
let allBankQuestions = [];
let favoriteIds = [];
let topicColors = {};
let bankTopic = "";
let bankQuery = "";
let bankSort = "id";
let mistakeSort = "newest";
let favoriteSort = "newest";
let selectedFile = null;
let materialData = { items: [], folders: [] };
let materialsLoaded = false;
let topicFolders = [];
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
function localProfileList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

function saveProfileList(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Current-session feedback still works. */ }
}

let selectedCalendarDate = localDateKey(new Date());
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let editingEventId = "";
let reminderInterval = 0;

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

async function api(route, options) {
  let response;
  const routeName = String(route).split("?", 1)[0];
  const usesAi = ["ai", "chat", "answer", "generate-slides", "generate-material", "material-generate", "youtube-search"].includes(routeName);
  if (usesAi && sessionAiCredentials?.key) {
    const requestOptions = options ? { ...options } : {};
    const headers = new Headers(requestOptions.headers || {});
    headers.set("X-ScoreUp-AI-Provider", sessionAiCredentials.provider);
    headers.set("X-ScoreUp-AI-Key", sessionAiCredentials.key);
    requestOptions.headers = headers;
    options = requestOptions;
  }
  const safeToRetry = !options || !options.method || options.method.toUpperCase() === "GET";
  const videoSearch = String(route).startsWith("youtube-search");
  const retryLimit = videoSearch ? 4 : 2;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch("/api/" + route, options);
      break;
    } catch {
      if (safeToRetry && attempt < retryLimit) {
        await new Promise(resolve => window.setTimeout(resolve, videoSearch ? 350 * (attempt + 1) : 250 * (attempt + 1)));
        continue;
      }
      throw new Error(videoSearch
        ? "Can't reach SCOREUP's Java server. Run the project in NetBeans, open the URL shown in Output, then refresh."
        : "SCOREUP is offline right now. Reopen the local app and try again.");
    }
  }
  let contents;
  try { contents = await response.json(); } catch { contents = null; }
  const message = typeof contents?.error === "string" && contents.error.trim()
    ? contents.error : "Request failed (" + response.status + "). Please try again.";
  if (!response.ok) {
    if (response.status === 401 && user) {
      sessionAiCredentials = null;
      stopStudyTimeTracking();
      user = null;
      petActiveTickAt = 0;
      resetQuiz();
      byId("quiz-card").hidden = true;
      byId("workspace").hidden = true;
      byId("auth").hidden = false;
      document.querySelector(".skip-link").href = "#auth-title";
      document.title = "Sign in | SCOREUP";
      status("auth-status", message + " Your details are still filled in.", true);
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

function setTrashIcon(button) {
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M10 11v7m4-7v7M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>';
}

function styleTopicPill(node, topic) {
  const color = topicColors[String(topic).toLowerCase()];
  if (color) node.style.setProperty("--topic-color", color);
  else node.style.removeProperty("--topic-color");
}

function showInlineDelete(container, message, onConfirm, onCancel = () => {}, anchor = null) {
  container.querySelector(":scope > .inline-confirm")?.remove();
  const panel = element("div", "", "inline-confirm");
  panel.append(element("span", message));
  const restore = () => { if (anchor) anchor.hidden = false; panel.remove(); };
  const cancel = action("Cancel", () => { restore(); onCancel(); }, "button ghost small-button");
  const confirm = action("Delete", async () => {
    confirm.disabled = true;
    cancel.disabled = true;
    try { await onConfirm(); restore(); }
    catch (error) { confirm.disabled = false; cancel.disabled = false; toast(error.message, "error"); }
  }, "button mini-delete small-button");
  panel.append(cancel, confirm);
  if (anchor) { anchor.hidden = true; anchor.insertAdjacentElement("afterend", panel); }
  else container.append(panel);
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
  byId("theme-icon").textContent = dark ? "☾" : "☀";
  byId("theme-label").textContent = dark ? "Light mode" : "Dark mode";
  byId("theme-toggle").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  document.querySelector('meta[name="theme-color"]').setAttribute("content", dark ? "#15132a" : "#3d51e8");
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

// Give the login illustration a little life when a pointer passes nearby.
// The motion stays subtle and is disabled for touch and reduced-motion users.
const authStudyArt = document.querySelector(".auth-study-art");
const authFloaters = authStudyArt
  ? [...authStudyArt.querySelectorAll("[data-reactive-float]")]
  : [];
const authReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let authPointerPosition = null;
let authFloatFrame = 0;

function resetAuthFloaters() {
  authFloaters.forEach((item) => {
    item.style.setProperty("--repel-x", "0px");
    item.style.setProperty("--repel-y", "0px");
  });
}

if (authStudyArt && authFloaters.length) {
  authStudyArt.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || authReducedMotion?.matches) return;
    authPointerPosition = { x: event.clientX, y: event.clientY };
    if (authFloatFrame) return;

    authFloatFrame = window.requestAnimationFrame(() => {
      authFloatFrame = 0;
      if (!authPointerPosition) return;

      const maxDistance = 155;
      const maxShift = window.matchMedia("(max-width: 980px)").matches ? 8 : 14;
      authFloaters.forEach((item) => {
        const rect = item.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - authPointerPosition.x;
        const dy = rect.top + rect.height / 2 - authPointerPosition.y;
        const distance = Math.hypot(dx, dy);
        const strength = Math.max(0, (maxDistance - distance) / maxDistance);
        const shift = maxShift * strength;
        const divisor = distance || 1;
        item.style.setProperty("--repel-x", `${(dx / divisor * shift).toFixed(1)}px`);
        item.style.setProperty("--repel-y", `${(dy / divisor * shift).toFixed(1)}px`);
      });
    });
  });

  authStudyArt.addEventListener("pointerleave", () => {
    authPointerPosition = null;
    resetAuthFloaters();
  });

  authReducedMotion?.addEventListener?.("change", (event) => {
    if (!event.matches) return;
    authPointerPosition = null;
    resetAuthFloaters();
  });
}

const loginPanda = document.querySelector(".login-mascot");
let loginPandaHovered = false;
let loginPandaJumpUntil = 0;

function exciteLoginPanda() {
  if (!loginPanda) return;
  loginPandaJumpUntil = authReducedMotion?.matches ? 0 : performance.now() + 850;
}

loginPanda?.addEventListener("click", exciteLoginPanda);
loginPanda?.addEventListener("pointerenter", (event) => {
  if (event.pointerType === "touch" || authReducedMotion?.matches) return;
  loginPandaHovered = true;
  loginPandaJumpUntil = performance.now() + 850;
});
loginPanda?.addEventListener("pointerleave", () => { loginPandaHovered = false; });
loginPanda?.addEventListener("keydown", (event) => {
  if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  exciteLoginPanda();
});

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
  pet: "Care for your study companion",
  schedule: "Plan study time and track exams",
  materials: "Turn material into practice",
  practice: "Test what you know",
  history: "Every attempt you have saved",
  mistakes: "Fix the questions you missed",
  favorites: "Review questions you saved",
  tutor: "Ask anything about your coursework"
};
const pageTitles = {
  dashboard: "Overview", pet: "My Pet", schedule: "Calendar", materials: "Learning materials", practice: "Practice quiz",
  history: "Quiz history", mistakes: "Mistake notebook", favorites: "Favorites", tutor: "AI tutor", profile: "Your profile"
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
  currentPage = page.dataset.page;
  document.title = pageName(page) + " | SCOREUP";
  if (currentPage === "schedule" && user) {
    renderCalendar();
    renderSelectedDay();
  }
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

byId("open-profile").addEventListener("click", () => go("profile"));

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
  /* Dashboard shortcut tiles navigate the same way as sidebar links. */
  const tile = event.target.closest(".quick-action[data-go]");
  if (tile) go(tile.dataset.go);
});

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */

function setFieldError(field, message) {
  const input = authForm.elements[field];
  const error = byId(field === "id" ? "account-error" : field + "-error");
  if (error) {
    error.textContent = message || "";
    error.hidden = !message;
  }
  if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
}

function clearAuthErrors() {
  for (const field of ["name", "id", "pw"]) setFieldError(field, "");
}

function setSubmitBusy(button, busy, label) {
  button.classList.toggle("is-loading", busy);
  button.disabled = busy;
  const text = button.querySelector(".button-label");
  if (!text) return;
  if (busy) {
    button.dataset.idleLabel = text.textContent;
    text.textContent = label || "Please wait…";
  } else if (button.dataset.idleLabel) {
    text.textContent = button.dataset.idleLabel;
    delete button.dataset.idleLabel;
  }
}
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
    byId("account-label").textContent = signup ? "School email address" : "Email or user ID";
    byId("account-hint").textContent = signup
      ? "Use the email you want to sign in with. A student email such as you@siswa.um.edu.my works well."
      : "Your school email, Gmail, or the user ID you signed up with.";
    byId("pw-hint").hidden = !signup;
    byId("auth-title").textContent = signup ? "Create your account" : "Welcome back";
    byId("auth-description").textContent = signup ? "Set up your study workspace in a few seconds." : "Sign in to your study workspace.";
    byId("auth-description").hidden = false;
    byId("auth-submit").querySelector(".button-label").textContent = signup ? "Create account" : "Sign in";
    byId("forgot-password").hidden = signup;
    byId("reset-form").hidden = true;
    authForm.hidden = false;
    clearAuthErrors();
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
  document.querySelector(".auth-content").classList.add("is-resetting");
  byId("auth-description").hidden = true;
  authForm.hidden = true;
  byId("reset-form").hidden = false;
  byId("reset-email-step").hidden = false;
  byId("reset-code-step").hidden = true;
  byId("reset-pw-hint").hidden = true;
  status("reset-status");
  updateResetPasswordIndicators();
  byId("reset-form").elements.email.value = authForm.elements.id.value.trim();
  byId("auth-title").textContent = "Reset your password";
  byId("reset-form").elements.email.focus();
});

function returnToSignIn() {
  document.querySelector(".auth-content").classList.remove("is-resetting");
  window.clearInterval(resetResendTimer);
  resetResendTimer = 0;
  byId("resend-reset-code").disabled = false;
  byId("reset-resend-countdown").textContent = "";
  const identifier = byId("reset-form").elements.email.value.trim();
  byId("reset-form").reset();
  byId("reset-email-error").hidden = true;
  byId("reset-code-error").hidden = true;
  byId("reset-pw-error").hidden = true;
  byId("reset-confirm-error").hidden = true;
  renderResetCodeDigits();
  status("reset-status");
  byId("reset-pw-valid").hidden = true;
  byId("reset-confirm-valid").hidden = true;
  if (identifier) authForm.elements.id.value = identifier;
  document.querySelector('[data-auth="login"]').click();
}
byId("reset-back").addEventListener("click", returnToSignIn);
byId("reset-email-back").addEventListener("click", returnToSignIn);

let resetResendTimer = 0;
function startResetResendCooldown(seconds = 120) {
  window.clearInterval(resetResendTimer);
  const button = byId("resend-reset-code");
  const countdown = byId("reset-resend-countdown");
  let remaining = Math.max(0, Math.ceil(Number(seconds) || 120));
  const update = () => {
    if (remaining <= 0) {
      button.disabled = false;
      countdown.textContent = "";
      window.clearInterval(resetResendTimer);
      resetResendTimer = 0;
      return;
    }
    button.disabled = true;
    countdown.textContent = "Resend in " + Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0");
    remaining--;
  };
  update();
  if (remaining > 0) resetResendTimer = window.setInterval(update, 1000);
}

async function sendResetCode(identifier, button) {
  if (button.disabled) return false;
  let cooldownSeconds = 0;
  setSubmitBusy(button, true, "Sending…");
  status("reset-status", "Sending verification code…");
  try {
    const result = await api("reset-request", post(new URLSearchParams({ email: identifier })));
    cooldownSeconds = Number(result.retryAfterSeconds) || 0;
    if (!result.sent) {
      if (result.accountExists === false) {
        status("reset-status", result.message || "No account has been created with this email or username.", true);
      } else {
        status("reset-status", result.message || "Please wait before requesting another code.", true);
      }
      return false;
    }
    status("reset-status");
    return true;
  } catch (error) {
    status("reset-status", error.message, true);
    return false;
  } finally {
    setSubmitBusy(button, false);
    if (cooldownSeconds > 0) startResetResendCooldown(cooldownSeconds);
  }
}

byId("send-reset-code").addEventListener("click", async () => {
  const form = byId("reset-form");
  const button = byId("send-reset-code");
  const identifier = form.elements.email.value.trim();
  const emailError = byId("reset-email-error");
  const validIdentifier = Boolean(identifier) && identifier.length <= 150 && !/[\s\p{C}]/u.test(identifier);
  emailError.textContent = validIdentifier ? "" : "Enter the email or username on your account.";
  emailError.hidden = validIdentifier;
  form.elements.email.setAttribute("aria-invalid", validIdentifier ? "false" : "true");
  if (!validIdentifier) {
    form.elements.email.focus();
    return;
  }
  if (!await sendResetCode(identifier, button)) return;
  byId("reset-code-step").hidden = false;
  byId("reset-email-step").hidden = true;
  form.elements.email.value = identifier;
  form.elements.code.focus();
});

byId("resend-reset-code").addEventListener("click", async () => {
  const form = byId("reset-form");
  const button = byId("resend-reset-code");
  if (button.disabled) return;
  if (await sendResetCode(form.elements.email.value.trim(), button)) {
    status("reset-status");
  }
});

byId("reset-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const { email, code, newPassword, confirmPassword } = form.elements;
  const button = form.querySelector("button.primary");
  if (button.disabled) return;
  const codeOk = /^\d{6}$/.test(code.value.trim());
  const pwOk = newPassword.value.length >= 8;
  const confirmOk = newPassword.value === confirmPassword.value;
  updateResetPasswordIndicators();
  const codeError = byId("reset-code-error");
  const pwError = byId("reset-pw-error");
  codeError.textContent = codeOk ? "" : "Enter all 6 digits.";
  codeError.hidden = codeOk;
  code.setAttribute("aria-invalid", codeOk ? "false" : "true");
  pwError.textContent = pwOk ? "" : "Password is too short.";
  pwError.hidden = pwOk;
  byId("reset-pw-hint").hidden = pwOk;
  newPassword.setAttribute("aria-invalid", pwOk ? "false" : "true");
  const confirmError = byId("reset-confirm-error");
  confirmError.textContent = confirmOk ? "" : "Passwords do not match.";
  confirmError.hidden = confirmOk;
  confirmPassword.setAttribute("aria-invalid", confirmOk ? "false" : "true");
  if (!codeOk) { code.focus(); return; }
  if (!pwOk) { newPassword.focus(); return; }
  if (!confirmOk) { confirmPassword.focus(); return; }
  setSubmitBusy(button, true, "Saving…");
  status("reset-status");
  try {
    await api("reset-password", post(new URLSearchParams({ email: email.value.trim(), code: code.value.trim(), password: newPassword.value })));
    byId("reset-form").hidden = true;
    document.querySelector(".auth-content").classList.remove("is-resetting");
    authForm.hidden = false;
    byId("auth-description").hidden = false;
    byId("auth-title").textContent = "Welcome back";
    byId("auth-description").textContent = "Sign in to your study workspace.";
    status("auth-status", "Password changed. Sign in with your new password.");
    newPassword.value = "";
    form.elements.code.value = "";
    confirmPassword.value = "";
    updateResetPasswordIndicators();
    authForm.elements.pw.value = "";
    authForm.elements.id.value = email.value.trim();
    window.clearInterval(resetResendTimer);
    resetResendTimer = 0;
    byId("resend-reset-code").disabled = false;
    byId("reset-resend-countdown").textContent = "";
  } catch (error) {
    status("reset-status", error.message, true);
  } finally {
    setSubmitBusy(button, false);
  }
});

const resetCodeInput = byId("reset-form").elements.code;
const resetPasswordInput = byId("reset-form").elements.newPassword;
const resetConfirmInput = byId("reset-form").elements.confirmPassword;
const resetPasswordValid = element("span", "✓", "password-valid-icon");
resetPasswordValid.id = "reset-pw-valid";
resetPasswordValid.setAttribute("aria-hidden", "true");
resetPasswordValid.hidden = true;
resetPasswordInput.closest(".password-entry").append(resetPasswordValid);
const resetConfirmValid = element("span", "✓", "password-valid-icon");
resetConfirmValid.id = "reset-confirm-valid";
resetConfirmValid.setAttribute("aria-hidden", "true");
resetConfirmValid.hidden = true;
const confirmPasswordEntry = element("span", "", "password-check-entry");
resetConfirmInput.replaceWith(confirmPasswordEntry);
confirmPasswordEntry.append(resetConfirmInput, resetConfirmValid);
function updateResetPasswordIndicators() {
  const passwordAcceptable = resetPasswordInput.value.length >= 8;
  const confirmationMatches = resetConfirmInput.value.length > 0
    && resetPasswordInput.value === resetConfirmInput.value;
  resetPasswordValid.hidden = !passwordAcceptable;
  resetConfirmValid.hidden = !confirmationMatches;
}
updateResetPasswordIndicators();
function renderResetCodeDigits() {
  const digits = [...byId("reset-code-step").querySelectorAll(".verification-code-digit")];
  const value = resetCodeInput.value.replace(/\D/g, "").slice(0, 6);
  if (value !== resetCodeInput.value) resetCodeInput.value = value;
  digits.forEach((cell, index) => {
    cell.textContent = value[index] || "";
    cell.classList.toggle("is-current", index === value.length && value.length < 6);
  });
}
resetCodeInput.addEventListener("input", () => {
  renderResetCodeDigits();
  byId("reset-code-error").hidden = true;
  resetCodeInput.removeAttribute("aria-invalid");
});
resetPasswordInput.addEventListener("input", () => {
  byId("reset-pw-error").hidden = true;
  byId("reset-pw-hint").hidden = true;
  resetPasswordInput.removeAttribute("aria-invalid");
  updateResetPasswordIndicators();
});
resetPasswordInput.addEventListener("blur", () => {
  byId("reset-pw-hint").hidden = resetPasswordInput.value.length >= 8;
});
resetConfirmInput.addEventListener("input", () => {
  byId("reset-confirm-error").hidden = true;
  resetConfirmInput.removeAttribute("aria-invalid");
  updateResetPasswordIndicators();
});

authForm.addEventListener("submit", async event => {
  event.preventDefault();
  const submit = byId("auth-submit");
  if (submit.disabled) return;
  const { id, pw, name } = authForm.elements;
  const signup = authMode === "signup";
  clearAuthErrors();
  if (!id.value.trim()) {
    setFieldError("id", signup ? "Enter the email address you want to use." : "Enter your email address or user ID.");
    id.focus();
    return;
  }
  if (signup && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id.value.trim())) {
    setFieldError("id", "Enter a valid email address, for example you@siswa.um.edu.my.");
    id.focus();
    return;
  }
  if (!pw.value) {
    setFieldError("pw", "Enter your password.");
    pw.focus();
    return;
  }
  if (signup && pw.value.length < 8) {
    setFieldError("pw", "Use at least 8 characters so nobody can guess it.");
    pw.focus();
    return;
  }
  if (signup && !name.value.trim()) {
    setFieldError("name", "Enter the name you want to see on your dashboard.");
    name.focus();
    return;
  }
  setSubmitBusy(submit, true, signup ? "Creating account…" : "Signing in…");
  status("auth-status");
  try {
    const account = await api(authMode, post(new URLSearchParams({ id: id.value.trim(), pw: pw.value, name: name.value.trim() })));
    authForm.reset();
    clearAuthErrors();
    await enterWorkspace(account, signup);
  } catch (error) {
    status("auth-status", error.message, true);
  } finally {
    setSubmitBusy(submit, false);
  }
});

async function enterWorkspace(account, newSignup = false) {
  user = account;
  petActiveTickAt = document.hidden ? 0 : Date.now();
  if (newSignup) grantPetWelcomeBonus();
  recordStudyDay();
  achievementsReady = false;
  loadTopicColors();
  byId("profile-name").textContent = user.name;
  byId("profile-display-name").textContent = user.name;
  byId("profile-nickname").value = user.name;
  byId("profile-username-input").value = user.username || user.id.split("@")[0];
  byId("profile-email").textContent = user.id;
  let preset = "";
  try { preset = localStorage.getItem("scoreup-avatar-choice:" + user.id) || ""; } catch { /* use the saved photo */ }
  setAvatar(user.avatar, user.name, preset);
  renderProfileRewards();
  byId("greeting").textContent = "Welcome, " + user.name;
  renderDailyStudyTime();
  ensureDailyCheckIn();
  renderDailyTasks();
  renderWeeklyTasks();
  renderPet();
  renderWeeklyXpChart();
  if (!petCountdownInterval) petCountdownInterval = window.setInterval(() => {
    if (!user) return;
    advancePetActiveTime();
    renderPet();
  }, 1000);
  if (!dailyStudyRefreshInterval) dailyStudyRefreshInterval = window.setInterval(() => {
    renderDailyStudyTime();
    if (user) {
      recordStudyDay();
      ensureDailyCheckIn();
      renderDailyTasks();
      renderWeeklyTasks();
      renderPet();
      renderWeeklyXpChart();
    }
  }, 30000);
  renderStudyStreak();
  byId("auth").hidden = true;
  byId("workspace").hidden = false;
  startStudyTimeTracking();
  document.querySelector(".skip-link").href = "#main";
  setPage(false);
  window.scrollTo({ top: 0, behavior: "instant" });
  document.activeElement?.blur?.();
  try {
    await Promise.all([refreshBank(), refreshProgress(), refreshMaterials(), refreshTutorHistory(), refreshSchedule()]);
    await refreshFavorites();
    achievementsReady = true;
    refreshAchievementDisplay();
  } catch (error) {
    achievementsReady = true;
    status("app-status", error.message, true);
    refreshAchievementDisplay();
  }
}

/** Applies a saved photo, ready-made emoji, or initial to the profile avatars. */
function setAvatar(dataUrl, name = user?.name || "", preset = "") {
  let frame = "default";
  if (user) {
    try { frame = localStorage.getItem("study-tutor-avatar-frame:" + user.id) || "default"; }
    catch { /* Use the classic frame for this visit. */ }
  }
  for (const avatar of [byId("avatar"), byId("profile-avatar-preview"), byId("profile-avatar-popover-image")]) {
    const photo = Boolean(dataUrl) && !preset;
    avatar.textContent = photo ? "" : (preset || Array.from(name.trim())[0]?.toUpperCase() || "?");
    avatar.style.backgroundImage = photo ? "url(\"" + dataUrl + "\")" : "";
    avatar.classList.toggle("has-photo", photo);
    avatar.classList.toggle("is-preset", Boolean(preset));
    avatar.dataset.frame = frame;
  }
}

function dailyStudyTimeKey() {
  return "scoreup-study-seconds:" + user.id + ":" + localDateKey(new Date());
}
function lifetimeOnlineTimeKey() {
  return user ? "scoreup-online-seconds-total:" + user.id : "";
}
function lifetimeOnlineSeconds() {
  if (!user) return 0;
  try {
    const key = lifetimeOnlineTimeKey();
    const saved = localStorage.getItem(key);
    if (saved !== null) return Math.max(0, Number(saved) || 0);
    const prefix = "scoreup-study-seconds:" + user.id + ":";
    let total = 0;
    for (let index = 0; index < localStorage.length; index++) {
      const storedKey = localStorage.key(index);
      if (storedKey?.startsWith(prefix)) total += Math.max(0, Number(localStorage.getItem(storedKey)) || 0);
    }
    localStorage.setItem(key, String(total));
    return total;
  } catch { return 0; }
}
function formatOnlineDuration(seconds) {
  const minutes = Math.max(0, Math.floor((Number(seconds) || 0) / 60));
  const hours = Math.floor(minutes / 60);
  return hours ? hours + "h" + (minutes % 60 ? " " + minutes % 60 + "m" : "") : minutes + "m";
}
function renderDailyStudyTime() {
  if (!user || !byId("metric-study-time")) return;
  let seconds = 0;
  try { seconds = Number(localStorage.getItem(dailyStudyTimeKey())) || 0; } catch { /* show this visit's saved total */ }
  byId("metric-study-time").textContent = formatOnlineDuration(seconds);
  renderOnlineTime();
}
function saveStudyTimeSegment() {
  if (!user || !studySegmentStarted) return;
  const now = Date.now();
  const elapsedMilliseconds = Math.max(0, now - studySegmentStarted);
  if (elapsedMilliseconds > MAX_STUDY_TRACK_GAP_SECONDS * 1000) {
    // A suspended browser can resume with a large Date.now() gap. Do not count it as study time.
    studySegmentStarted = now;
    return;
  }
  const seconds = Math.floor(elapsedMilliseconds / 1000);
  if (!seconds) return;
  studySegmentStarted += seconds * 1000;
  try {
    const lifetime = lifetimeOnlineSeconds() + seconds;
    const key = dailyStudyTimeKey();
    const total = (Number(localStorage.getItem(key)) || 0) + seconds;
    localStorage.setItem(key, String(total));
    localStorage.setItem(lifetimeOnlineTimeKey(), String(lifetime));
  } catch { /* the visible metric still refreshes */ }
  renderDailyStudyTime();
}
function startStudyTimeTracking() {
  if (!user || document.hidden) return;
  if (studySegmentStarted) return;
  studySegmentStarted = Date.now();
  if (!studyTrackInterval) studyTrackInterval = window.setInterval(saveStudyTimeSegment, 10000);
}
function stopStudyTimeTracking() {
  saveStudyTimeSegment();
  studySegmentStarted = 0;
  window.clearInterval(studyTrackInterval);
  studyTrackInterval = 0;
}

const profileAvatarHover = byId("profile-avatar-hover");
const profileAvatarTrigger = byId("profile-avatar-trigger");
const profileAvatarPopover = byId("profile-avatar-popover");
function showProfileAvatarPopover(show) {
  profileAvatarPopover.hidden = !show;
  profileAvatarTrigger.setAttribute("aria-expanded", String(show));
}
profileAvatarHover.addEventListener("focusout", event => {
  if (!profileAvatarHover.contains(event.relatedTarget)) showProfileAvatarPopover(false);
});
profileAvatarTrigger.addEventListener("click", () => showProfileAvatarPopover(profileAvatarPopover.hidden));

byId("signout").addEventListener("click", async () => {
  sessionAiCredentials = null;
  try {
    await api("logout", post());
    stopStudyTimeTracking();
    location.replace(location.pathname);
  } catch (error) {
    status("app-status", error.message, true);
  }
});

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
    try { localStorage.removeItem("scoreup-avatar-choice:" + user.id); } catch { /* uploaded photo still applies now */ }
    setAvatar(user.avatar, user.name);
    toast("Profile photo updated.");
  } catch (error) { toast(error.message, "error"); }
});

document.querySelectorAll("[data-avatar]").forEach(button => button.addEventListener("click", () => {
  const preset = button.dataset.avatar;
  try { localStorage.setItem("scoreup-avatar-choice:" + user.id, preset); } catch { /* preset stays until reload */ }
  setAvatar("", user.name, preset);
}));

function syncProfileIdentity(resetInputs = true) {
  byId("profile-name").textContent = user.name;
  byId("greeting").textContent = "Welcome, " + user.name;
  byId("profile-display-name").textContent = user.name;
  byId("profile-email").textContent = user.id;
  if (resetInputs) {
    byId("profile-nickname").value = user.name;
    byId("profile-username-input").value = user.username || user.id.split("@")[0];
  }
  let preset = "";
  try { preset = localStorage.getItem("scoreup-avatar-choice:" + user.id) || ""; }
  catch { /* Keep the current picture if browser storage is unavailable. */ }
  setAvatar(user.avatar, user.name, preset);
}

byId("profile-details-form").addEventListener("submit", async event => {
  event.preventDefault();
  const nickname = byId("profile-nickname").value.trim();
  const usernameInput = byId("profile-username-input");
  const username = usernameInput.value.trim();
  if (!nickname) {
    status("profile-details-status", "Add a nickname to continue.", true);
    byId("profile-nickname").focus();
    return;
  }
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) {
    status("profile-details-status", "Use 3–30 letters, numbers, dots, underscores, or hyphens for your username.", true);
    usernameInput.focus();
    return;
  }
  const saveButton = event.currentTarget.querySelector("button[type='submit']");
  setSubmitBusy(saveButton, true, "Saving…");
  try {
    const currentUsername = user.username || user.id.split("@")[0];
    if (username !== currentUsername) user = await api("profile-username", post(new URLSearchParams({ username })));
    if (nickname !== user.name) user = await api("profile-name", post(new URLSearchParams({ name: nickname })));
    syncProfileIdentity();
    status("profile-details-status", "Profile saved.");
  } catch (error) {
    syncProfileIdentity(false);
    status("profile-details-status", error.message, true);
  } finally { setSubmitBusy(saveButton, false); }
});

byId("profile-ai-key-form").addEventListener("submit", event => {
  event.preventDefault();
  const provider = byId("profile-ai-provider").value;
  const input = byId("profile-ai-key-input");
  const key = input.value.trim();
  if (!key || key.length > 512 || /[\u0000-\u001f\u007f]/.test(key)) {
    status("profile-ai-key-status", "Paste a valid API key (up to 512 characters).", true);
    input.focus();
    return;
  }
  sessionAiCredentials = { provider, key };
  input.value = "";
  status("profile-ai-key-status", provider + " key is active for this tab. It will be used only for AI requests.");
});

byId("profile-ai-key-clear").addEventListener("click", () => {
  sessionAiCredentials = null;
  byId("profile-ai-key-input").value = "";
  status("profile-ai-key-status", "Personal API key removed. The site's configured AI provider will be used.");
});

byId("profile-ai-provider").addEventListener("change", event => {
  if (sessionAiCredentials && sessionAiCredentials.provider !== event.currentTarget.value) {
    sessionAiCredentials = null;
    byId("profile-ai-key-input").value = "";
    status("profile-ai-key-status", "Provider changed, so the previous session key was cleared. Paste a key for this provider.");
  }
});

byId("about-student-tutor").addEventListener("click", () => byId("about-scoreup-dialog").showModal());
for (const id of ["close-about-scoreup", "about-scoreup-done"]) {
  byId(id).addEventListener("click", () => byId("about-scoreup-dialog").close());
}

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

async function refreshBank(preferred = "") {
  allBankQuestions = await api("questions");
  bankQuestions = materialsLoaded
    ? allBankQuestions.filter(item => topicIsInMaterials(item.topic))
    : allBankQuestions;
  const topics = new Map();
  for (const item of bankQuestions) topics.set(item.topic.toLowerCase(), item.topic);
  const topicNames = [...topics.values()].sort((a, b) => a.localeCompare(b));
  availableTopics = topicNames;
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
  }
  if (preferred) {
    const chosen = topics.get(String(preferred).toLowerCase());
    if (chosen) { selectedPracticeTopics.clear(); selectedPracticeTopics.add(chosen); }
  }
  const favoriteOption = element("option", "☆ My favorite questions");
  favoriteOption.value = FAVORITES_TOPIC;
  favoriteOption.disabled = favoriteIds.length === 0;
  topicSelect.append(favoriteOption);
  syncPracticeTopicSelect();

  const bankFilter = byId("bank-topic-filter");
  if (bankFilter) fillTopicFilter(bankFilter, topicNames, "All topics", bankTopic);
  if (!topicNames.some(topic => topic.toLowerCase() === bankTopic.toLowerCase())) bankTopic = "";
  renderBank();
  renderPracticeTopicBrowser();

  byId("start-practice").disabled = !selectedPracticeTopics.size || Boolean(quiz);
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
  materialsLoaded = true;
  try {
    const folders = await api("topic-folders");
    topicFolders = Array.isArray(folders.folders) ? folders.folders : [];
  } catch { topicFolders = []; }
  renderMaterials(result);
  await refreshBank();
  if (progress) await refreshProgress();
  /* The progress pages render in parallel with this call, so they may have
     grouped their cards before the topic-to-folder map arrived. Re-group them
     now that the map is known. */
  if (progress) {
    renderMistakes();
    renderHistory();
  }
  renderPracticeTopicBrowser();
  const materialsNext = byId("materials-next-step");
  if (materialsNext) {
    materialsNext.replaceChildren();
    const count = (materialData.items || []).length;
    if (count) {
      materialsNext.append("You have ");
      materialsNext.append(element("strong", count + (count === 1 ? " file" : " files")));
      materialsNext.append(" saved. Generate a quiz from them in ");
      materialsNext.append(element("strong", "Practice"));
      materialsNext.append(".");
    } else {
      materialsNext.append("Upload one file — then pick its topic so practice questions match it.");
    }
  }
  refreshAchievementDisplay();
}

/* ---------- Folder-first browsing ----------
   Every list that can grow long (materials, practice topics, mistakes, history)
   is grouped by folder first. The user opens a folder, then picks a topic
   inside it, so a large library never turns into one flat wall of entries. */

const OTHERS_FOLDER = "Others";

function topicIsInMaterials(topic) {
  if (!materialsLoaded) return true;
  const key = String(topic || "").trim().toLowerCase();
  return Boolean(key) && (materialData.items || []).some(item => String(item.topic || "").trim().toLowerCase() === key);
}

/* Map every known topic to the folder that holds it. Materials are the source
   of truth; anything not attached to a material sits in the shared Others
   folder so no separate "Other topics" bucket ever appears. */
function topicFolderMap() {
  const map = new Map();
  /* Server-provided map wins: it knows the folder even for a topic whose
     material was renamed or removed. */
  for (const entry of topicFolders || []) {
    const folder = String(entry.name || "").trim();
    if (!folder) continue;
    for (const topic of entry.topics || []) {
      const key = String(topic).trim().toLowerCase();
      if (key) map.set(key, folder);
    }
  }
  for (const item of materialData.items || []) {
    const topic = String(item.topic || "").trim();
    if (!topic) continue;
    const folder = String(item.folder || "").trim() || OTHERS_FOLDER;
    const key = topic.toLowerCase();
    if (!map.has(key) || map.get(key) === OTHERS_FOLDER) map.set(key, folder);
  }
  return map;
}

function folderNameOf(folderData) {
  return typeof folderData === "string" ? folderData : String(folderData?.name || "");
}

/* Ordered folder names: real folders first (in the order the user made them),
   then the catch-all buckets last. */
function allFolderNames() {
  const names = [];
  for (const entry of materialData.folders || []) {
    const name = folderNameOf(entry);
    if (name && !names.some(existing => existing.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return names;
}

/* Group a list of { topic, ... } entries by folder. Returns an ordered array
   of { folder, items } so folders come first and topics sit inside them. */
function groupByFolder(entries) {
  const map = topicFolderMap();
  const groups = new Map();
  for (const entry of entries) {
    const topic = String(entry.topic || "").trim();
    const rawFolder = map.get(topic.toLowerCase()) || OTHERS_FOLDER;
    const canonicalFolder = allFolderNames().find(name => name.toLowerCase() === rawFolder.toLowerCase())
      || (rawFolder.toLowerCase() === OTHERS_FOLDER.toLowerCase() ? OTHERS_FOLDER : rawFolder);
    const key = canonicalFolder.toLowerCase();
    if (!groups.has(key)) groups.set(key, { folder: canonicalFolder, items: [] });
    groups.get(key).items.push(entry);
  }
  const order = allFolderNames();
  const ordered = order.map(name => groups.get(name.toLowerCase())).filter(Boolean);
  const knownKeys = new Set(ordered.map(group => group.folder.toLowerCase()));
  return [...ordered, ...[...groups.values()].filter(group => !knownKeys.has(group.folder.toLowerCase()))];
}

/* A collapsible "folder > topic" picker shared by the sorted sections.
   Rows stay collapsed by default so the list never becomes too long to scan. */
function folderTree(groups, options) {
  const settings = options || {};
  const tree = element("div", "", "folder-tree");
  for (const group of groups) {
    const details = element("details", "", "folder-tree-node");
    details.dataset.folder = group.folder;
    const topics = [...new Set(group.items.map(item => String(item.topic || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    const count = group.items.length;
    const summary = element("summary", "", "folder-tree-summary");
    summary.append(element("span", group.folder, "folder-tree-name"));
    summary.append(element("span", count + (count === 1 ? " item" : " items"), "folder-tree-count"));
    details.append(summary);
    if (topics.length) {
      const list = element("div", "", "folder-tree-topics");
      for (const topic of topics) {
        const button = action(topic, () => {
          if (settings.onPick) settings.onPick(topic, group.folder);
        }, "folder-tree-topic");
        button.dataset.topic = topic;
        list.append(button);
      }
      details.append(list);
    }
    tree.append(details);
  }
  return tree;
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
  checkScheduleReminders();
  clearInterval(reminderInterval);
  reminderInterval = window.setInterval(checkScheduleReminders, 30_000);
  refreshAchievementDisplay();
}

function eventsOn(date) {
  return scheduleEvents.filter(item => item.date === date).sort((a, b) => a.time.localeCompare(b.time));
}

function completedScheduleIds() {
  return user ? localProfileList("study-tutor-completed-events:" + user.id) : [];
}

function setScheduleCompletion(event, completed) {
  const key = "study-tutor-completed-events:" + user.id;
  const ids = completedScheduleIds().filter(id => id !== event.id);
  if (completed) ids.push(event.id);
  saveProfileList(key, ids);
  renderCalendar();
  renderSelectedDay();
  toast(completed ? "Task marked done." : "Task marked as not done.");
}

function renderCalendar() {
  const monthSelect = byId("calendar-month-select");
  const yearSelect = byId("calendar-year-select");
  if (!monthSelect.options.length) {
    for (let month = 0; month < 12; month++) {
      monthSelect.add(new Option(new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2020, month, 1)), String(month)));
    }
    for (let year = 1900; year <= 2100; year++) yearSelect.add(new Option(String(year), String(year)));
  }
  monthSelect.value = String(calendarMonth.getMonth());
  yearSelect.value = String(calendarMonth.getFullYear());
  const grid = byId("calendar-grid");
  grid.replaceChildren();
  const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  for (let index = 0; index < 42; index++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const key = localDateKey(date);
    const dayEvents = eventsOn(key);
    const completed = new Set(completedScheduleIds());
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
      const eventType = String(item.type || "").trim().toLowerCase();
      eventDots.append(element("span", (completed.has(item.id) ? "✓ " : "") + item.title,
        "calendar-event-chip " + (eventType === "exam" ? "exam-chip" : eventType === "work" ? "work-chip" : "study-chip")));
    }
    if (dayEvents.length > 2) eventDots.append(element("span", "+" + (dayEvents.length - 2) + " more", "calendar-more"));
    button.append(eventDots);
    button.addEventListener("click", () => {
      selectedCalendarDate = key;
      if (date.getMonth() !== calendarMonth.getMonth()) calendarMonth = new Date(date.getFullYear(), date.getMonth(), 1);
      byId("schedule-form").elements.date.value = key;
      renderCalendar();
      renderSelectedDay();
      if (dayEvents.length) showCalendarDay();
      else showScheduleForm();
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
  const completed = new Set(completedScheduleIds());
  if (!items.length) {
    host.append(element("p", "Nothing planned yet.", "muted"));
    return;
  }
  for (const item of items) {
    const type = String(item.type || "").trim().toLowerCase();
    const card = element("article", "", "schedule-event-card " + (type === "exam" ? "event-exam" : type === "work" ? "event-work" : "event-study"));
    if (completed.has(item.id)) card.classList.add("is-completed");
    const heading = element("div", "", "schedule-event-heading");
    if (type) heading.append(element("span", type.toUpperCase(), "event-kind"));
    heading.append(element("time", item.time, "schedule-event-time"));
    card.append(heading, element("h3", item.title));
    if (item.notes) card.append(element("p", item.notes, "muted"));
    const actions = element("div", "", "inline schedule-event-actions");
    const completeButton = action(completed.has(item.id) ? "✓ Done · undo" : "✓ Mark done",
      () => setScheduleCompletion(item, !completed.has(item.id)), "button ghost small-button task-complete");
    completeButton.setAttribute("aria-pressed", String(completed.has(item.id)));
    actions.append(completeButton);
    const editButton = action("✎", () => editScheduleEvent(item), "button ghost small-button icon-button");
    editButton.title = "Edit";
    editButton.setAttribute("aria-label", "Edit " + item.title);
    actions.append(editButton);
    const deleteButton = action("", () => {
      const controls = element("span", "", "schedule-delete-confirm");
      const confirm = action("✓", async () => {
        confirm.disabled = true;
        try {
          const result = await api("schedule-delete?" + new URLSearchParams({ id: item.id }), post());
          scheduleEvents = result.events || [];
          saveProfileList("study-tutor-completed-events:" + user.id, completedScheduleIds().filter(id => id !== item.id));
          renderCalendar(); renderSelectedDay(); refreshAchievementDisplay();
          toast("Event deleted.");
        } catch (error) { confirm.disabled = false; toast(error.message, "error"); }
      }, "button ghost small-button delete-approve");
      confirm.title = "Confirm delete"; confirm.setAttribute("aria-label", "Confirm delete " + item.title);
      const cancel = action("×", () => renderSelectedDay(), "button ghost small-button delete-cancel");
      cancel.title = "Cancel delete"; cancel.setAttribute("aria-label", "Cancel delete");
      controls.append(confirm, cancel);
      deleteButton.replaceWith(controls);
    }, "button ghost small-button icon-button schedule-delete");
    deleteButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M10 11v7m4-7v7M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>';
    deleteButton.title = "Delete";
    deleteButton.setAttribute("aria-label", "Delete " + item.title);
    actions.append(deleteButton);
    card.append(actions);
    host.append(card);
  }
}

function showCalendarDay() {
  byId("schedule-day-panel").hidden = false;
  byId("schedule-form-panel").hidden = true;
  const dialog = byId("calendar-day-dialog");
  if (!dialog.open) dialog.showModal();
}

function showScheduleForm() {
  resetScheduleForm();
  byId("schedule-form").elements.date.value = selectedCalendarDate;
  byId("schedule-day-panel").hidden = true;
  byId("schedule-form-panel").hidden = false;
  const dialog = byId("calendar-day-dialog");
  if (!dialog.open) dialog.showModal();
  byId("schedule-form").elements.title.focus();
}

function syncScheduleReminder() {
  const form = byId("schedule-form");
  const reminder = form.elements.reminder.value;
  byId("schedule-custom-alarm-time").required = true;
  if (reminder !== "custom") setCustomAlarmFromOffset(form.elements.time.value, Number(reminder));
}

function setCustomAlarmFromOffset(eventTime, reminderMinutes) {
  const [eventHour, eventMinute] = String(eventTime || "09:00").split(":").map(Number);
  const alarmClock = ((eventHour * 60 + eventMinute - Number(reminderMinutes || 0)) % 1440 + 1440) % 1440;
  byId("schedule-custom-alarm-time").value = String(Math.floor(alarmClock / 60)).padStart(2, "0")
    + ":" + String(alarmClock % 60).padStart(2, "0");
}

function customAlarmOffset(eventTime) {
  const [eventHour, eventMinute] = String(eventTime || "09:00").split(":").map(Number);
  const [alarmHour, alarmMinute] = String(byId("schedule-custom-alarm-time").value || "09:00").split(":").map(Number);
  if (!Number.isInteger(alarmHour) || !Number.isInteger(alarmMinute)) return NaN;
  const alarmMinuteOfDay = alarmHour * 60 + alarmMinute;
  const eventMinuteOfDay = eventHour * 60 + eventMinute;
  return (eventMinuteOfDay - alarmMinuteOfDay + 1440) % 1440;
}

function changeCalendarMonthYear() {
  const year = Number(byId("calendar-year-select").value);
  const month = Number(byId("calendar-month-select").value);
  const day = Number(selectedCalendarDate.slice(-2));
  const adjustedDay = Math.min(day, new Date(year, month + 1, 0).getDate());
  calendarMonth = new Date(year, month, 1);
  selectedCalendarDate = localDateKey(new Date(year, month, adjustedDay));
  byId("schedule-form").elements.date.value = selectedCalendarDate;
  renderCalendar();
  renderSelectedDay();
}

function editScheduleEvent(item) {
  editingEventId = item.id;
  const form = byId("schedule-form");
  form.elements.title.value = item.title;
  form.elements.notes.value = item.notes;
  form.elements.date.value = item.date;
  form.elements.time.value = item.time;
  const eventType = String(item.type || "").trim();
  form.elements.type.value = eventType;
  const reminder = Number(item.reminderMinutes);
  const presets = [0, 15, 60];
  form.elements.reminder.value = presets.includes(reminder) ? String(reminder) : "custom";
  setCustomAlarmFromOffset(item.time, reminder);
  syncScheduleReminder();
  byId("schedule-form-title").textContent = "Edit";
  byId("schedule-save").textContent = "Save changes";
  byId("schedule-day-panel").hidden = true;
  byId("schedule-form-panel").hidden = false;
  form.elements.title.focus();
}

function resetScheduleForm() {
  editingEventId = "";
  const form = byId("schedule-form");
  form.reset();
  form.elements.date.value = selectedCalendarDate;
  form.elements.time.value = "09:00";
  byId("schedule-type-options").hidden = true;
  byId("schedule-type-toggle").setAttribute("aria-expanded", "false");
  byId("schedule-reminder-options").hidden = true;
  byId("schedule-reminder-toggle").setAttribute("aria-expanded", "false");
  byId("schedule-form-title").textContent = "Add";
  byId("schedule-save").textContent = "Add to calendar";
  syncScheduleReminder();
}

function checkScheduleReminders() {
  if (!user) return;
  const now = Date.now();
  let shown;
  const completed = new Set(completedScheduleIds());
  try { shown = new Set(JSON.parse(localStorage.getItem("study-tutor-reminders:" + user.id) || "[]")); }
  catch { shown = new Set(); }
  for (const item of scheduleEvents) {
    if (completed.has(item.id)) continue;
    const eventTime = new Date(item.date + "T" + item.time).getTime();
    const reminderTime = eventTime - Number(item.reminderMinutes || 0) * 60_000;
    if (now < reminderTime || now > eventTime + 5 * 60_000 || shown.has(item.id)) continue;
    const type = String(item.type || "").trim().toLowerCase();
    const title = type === "exam" ? "Exam reminder" : type ? type[0].toUpperCase() + type.slice(1) + " reminder" : "Calendar reminder";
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
byId("calendar-month-select").addEventListener("change", changeCalendarMonthYear);
byId("calendar-year-select").addEventListener("change", changeCalendarMonthYear);
byId("schedule-form").elements.time.addEventListener("input", syncScheduleReminder);
byId("schedule-form").elements.time.addEventListener("change", syncScheduleReminder);
byId("schedule-custom-alarm-time").addEventListener("input", () => {
  byId("schedule-form").elements.reminder.value = "custom";
});
byId("schedule-type-toggle").addEventListener("click", () => {
  byId("schedule-reminder-options").hidden = true;
  byId("schedule-reminder-toggle").setAttribute("aria-expanded", "false");
  const options = byId("schedule-type-options");
  options.hidden = !options.hidden;
  byId("schedule-type-toggle").setAttribute("aria-expanded", String(!options.hidden));
});
byId("schedule-type-options").addEventListener("click", event => {
  const choice = event.target.closest("[role=option]");
  if (!choice) return;
  byId("schedule-form").elements.type.value = choice.textContent.trim();
  byId("schedule-type-options").hidden = true;
  byId("schedule-type-toggle").setAttribute("aria-expanded", "false");
  byId("schedule-form").elements.type.focus();
});
byId("schedule-reminder-toggle").addEventListener("click", () => {
  byId("schedule-type-options").hidden = true;
  byId("schedule-type-toggle").setAttribute("aria-expanded", "false");
  const options = byId("schedule-reminder-options");
  options.hidden = !options.hidden;
  byId("schedule-reminder-toggle").setAttribute("aria-expanded", String(!options.hidden));
  byId("schedule-custom-alarm-time").setAttribute("aria-expanded", String(!options.hidden));
});
byId("schedule-reminder-options").addEventListener("click", event => {
  const choice = event.target.closest("[data-reminder]");
  if (!choice) return;
  const form = byId("schedule-form");
  form.elements.reminder.value = choice.dataset.reminder;
  if (choice.dataset.reminder !== "custom") syncScheduleReminder();
  byId("schedule-reminder-options").hidden = true;
  byId("schedule-reminder-toggle").setAttribute("aria-expanded", "false");
  byId("schedule-custom-alarm-time").setAttribute("aria-expanded", "false");
  byId("schedule-custom-alarm-time").focus();
});
document.addEventListener("click", event => {
  if (!event.target.closest("#schedule-type-toggle, #schedule-type-options")) {
    byId("schedule-type-options").hidden = true;
    byId("schedule-type-toggle").setAttribute("aria-expanded", "false");
  }
  if (!event.target.closest("#schedule-reminder-toggle, #schedule-reminder-options")) {
    byId("schedule-reminder-options").hidden = true;
    byId("schedule-reminder-toggle").setAttribute("aria-expanded", "false");
    byId("schedule-custom-alarm-time").setAttribute("aria-expanded", "false");
  }
});
byId("calendar-today").addEventListener("click", () => {
  selectedCalendarDate = localDateKey(new Date()); calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  byId("schedule-form").elements.date.value = selectedCalendarDate; renderCalendar(); renderSelectedDay();
});
byId("add-day-event").addEventListener("click", showScheduleForm);
byId("close-day-dialog").addEventListener("click", () => byId("calendar-day-dialog").close());
byId("schedule-back-to-day").addEventListener("click", () => {
  resetScheduleForm();
  renderSelectedDay();
  byId("schedule-day-panel").hidden = false;
  byId("schedule-form-panel").hidden = true;
});
byId("calendar-day-dialog").addEventListener("click", event => {
  if (event.target === byId("calendar-day-dialog")) byId("calendar-day-dialog").close();
});
byId("schedule-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const wasEditing = Boolean(editingEventId);
  const rawType = form.elements.type.value.trim();
  const standardTypes = ["study", "work", "exercise", "exam"];
  const type = standardTypes.find(value => value === rawType.toLowerCase()) || rawType;
  const reminderOption = form.elements.reminder.value;
  const customReminder = customAlarmOffset(form.elements.time.value);
  const reminder = reminderOption === "custom" ? customReminder : Number(reminderOption);
  if (reminderOption === "custom" && (!Number.isInteger(reminder) || reminder < 0 || reminder > 1439)) {
    byId("schedule-custom-alarm-time").focus();
    status("schedule-status", "Choose a valid alarm time.", true);
    return;
  }
  const values = new URLSearchParams({ title: form.elements.title.value.trim(), notes: form.elements.notes.value.trim(),
    date: form.elements.date.value || selectedCalendarDate, time: form.elements.time.value, type,
    reminder: String(reminder) });
  try {
    const route = editingEventId ? "schedule-update?" + new URLSearchParams({ id: editingEventId }) : "schedule-create";
    const result = await api(route, post(values));
    scheduleEvents = result.events || [];
    selectedCalendarDate = form.elements.date.value;
    const chosen = new Date(selectedCalendarDate + "T12:00:00"); calendarMonth = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
    resetScheduleForm(); renderCalendar(); renderSelectedDay();
    byId("schedule-day-panel").hidden = false;
    byId("schedule-form-panel").hidden = true;
    refreshAchievementDisplay();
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

function syncPracticeTopicSelect() {
  const favorites = topicSelect.querySelector('option[value="' + FAVORITES_TOPIC + '"]');
  if (favorites?.selected && selectedPracticeTopics.size === 0) {
    selectedPracticeTopics.clear();
    for (const option of topicSelect.options) option.selected = option.value === FAVORITES_TOPIC;
  } else {
    if (favorites) favorites.selected = false;
    for (const option of topicSelect.options) option.selected = selectedPracticeTopics.has(option.value);
  }
  const selectedCount = selectedPracticeTopics.size;
  byId("practice-topic-status").textContent = favorites?.selected
    ? "Favorites" : selectedCount ? selectedCount + (selectedCount === 1 ? " topic" : " topics") : "";
  byId("start-practice").disabled = Boolean(quiz) || (!favorites?.selected && selectedCount === 0);
}

function renderPracticeTopicBrowser() {
  const host = byId("practice-topic-browser");
  if (!host) return;
  const previousOpen = new Map([...host.querySelectorAll("details")].map(folder => [folder.dataset.folder, folder.open]));
  host.replaceChildren();
  const entries = [];
  /* Quiz topics come from the question bank, but a student who has only uploaded
     materials should still see their folders instead of an empty panel. */
  const practiceTopics = availableTopics.length
    ? availableTopics
    : [...new Set((materialData.items || []).map(item => String(item.topic || "").trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b));
  for (const topic of [...selectedPracticeTopics]) {
    if (!practiceTopics.some(value => value.toLowerCase() === topic.toLowerCase())) selectedPracticeTopics.delete(topic);
  }
  for (const topic of practiceTopics) {
    const material = (materialData.items || []).find(item => String(item.topic).toLowerCase() === topic.toLowerCase());
    entries.push({ topic, material: material || null });
  }
  if (!entries.length) {
    host.append(element("p", "Upload a material or create a quiz to start practising.", "muted small"));
    return;
  }
  const groups = groupByFolder(entries);
  const tree = folderTree(groups, {
    onPick(topic) {
      const existing = [...selectedPracticeTopics].find(value => value.toLowerCase() === topic.toLowerCase());
      if (existing) selectedPracticeTopics.delete(existing); else selectedPracticeTopics.add(topic);
      syncPracticeTopicSelect();
      renderPracticeTopicBrowser();
    }
  });
  for (const details of tree.querySelectorAll("details")) {
    const topicButtons = [...details.querySelectorAll("[data-topic]")];
    const topics = topicButtons.map(button => button.dataset.topic);
    const selectedCount = topics.filter(topic => [...selectedPracticeTopics].some(value => value.toLowerCase() === topic.toLowerCase())).length;
    const allButton = action(selectedCount === topics.length ? "Clear folder" : "All topics", () => {
      if (selectedCount === topics.length) {
        for (const topic of topics) {
          const existing = [...selectedPracticeTopics].find(value => value.toLowerCase() === topic.toLowerCase());
          if (existing) selectedPracticeTopics.delete(existing);
        }
      } else topics.forEach(topic => selectedPracticeTopics.add(topic));
      syncPracticeTopicSelect();
      renderPracticeTopicBrowser();
    }, "folder-tree-topic folder-topic-chip folder-select-all");
    allButton.dataset.selectAll = "true";
    const list = details.querySelector(".folder-tree-topics");
    if (list) list.prepend(allButton);
  }
  for (const details of tree.querySelectorAll("details")) {
    details.open = previousOpen.has(details.dataset.folder) ? previousOpen.get(details.dataset.folder) : false;
  }
  for (const button of tree.querySelectorAll("[data-topic]")) {
    button.dataset.practiceTopic = button.dataset.topic;
    button.setAttribute("aria-pressed", String([...selectedPracticeTopics].some(topic => topic.toLowerCase() === button.dataset.topic.toLowerCase())));
    button.classList.toggle("is-selected", [...selectedPracticeTopics].some(topic => topic.toLowerCase() === button.dataset.topic.toLowerCase()));
    styleTopicPill(button, button.dataset.topic);
  }
  host.append(tree);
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
  fillMaterialQuizFolderChoices(items, folders);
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
    const colorLabel = element("label", "🎨", "folder-color-control");
    colorLabel.append(colorInput);
    colorLabel.addEventListener("click", event => event.stopPropagation());
    colorInput.addEventListener("click", event => event.stopPropagation());
    colorInput.addEventListener("change", () => saveFolder(name, name, colorInput.value, folder));
    /* Rename: swaps the title for a real input row with Save / Cancel.
       Cancel or Escape keeps the old name, so a stray click can never
       silently rename a folder. */
    const renameForm = element("form", "", "folder-rename-form");
    const renameInput = element("input", "", "folder-rename-input");
    renameInput.type = "text";
    renameInput.value = name;
    renameInput.maxLength = 60;
    renameInput.setAttribute("aria-label", "New name for the " + name + " folder");
    const renameSave = element("button", "Save", "button primary folder-rename-save");
    renameSave.type = "submit";
    const renameCancel = element("button", "Cancel", "button ghost folder-rename-cancel");
    renameCancel.type = "button";
    renameForm.append(renameInput, renameSave, renameCancel);
    renameForm.hidden = true;
    renameForm.addEventListener("click", event => event.stopPropagation());
    renameForm.addEventListener("submit", async event => {
      event.preventDefault();
      event.stopPropagation();
      const updated = renameInput.value.trim();
      if (!updated) { renameInput.focus(); toast("Enter a folder name.", "error"); return; }
      if (updated.toLowerCase() === name.toLowerCase()) { closeRename(); return; }
      await saveFolder(name, updated, colorInput.value, folder);
    });
    renameCancel.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); closeRename(); });
    function closeRename() {
      renameForm.hidden = true;
      heading.hidden = false;
      renameInput.value = name;
    }
    const rename = action("✎", () => {
      /* Expand first: a collapsed folder with a hidden summary looks like the
         folder disappeared, which reads as the pencil "hiding" it. */
      folder.open = true;
      heading.hidden = true;
      renameForm.hidden = false;
      renameInput.focus();
      renameInput.select();
    }, "folder-icon-button folder-rename");
    rename.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
    rename.title = "Rename folder"; rename.setAttribute("aria-label", "Rename " + name + " folder");
    rename.hidden = name.toLowerCase() === "others";
    const removeFolder = action("", () => {
      const count = items.filter(item => item.folder === name).length;
      const message = count ? "Move to Others?" : "Delete folder?";
      colorLabel.hidden = true;
      rename.hidden = true;
      showInlineDelete(folderActions, message, async () => {
        const result = await api("folder-delete?" + new URLSearchParams({ name }), post());
        renderMaterials(result);
        toast(count ? "Folder deleted. Its materials are in Others." : "Folder deleted.");
      }, () => { colorLabel.hidden = false; rename.hidden = name.toLowerCase() === "others"; }, removeFolder);
    }, "folder-icon-button folder-remove");
    setTrashIcon(removeFolder);
    removeFolder.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
    removeFolder.title = "Delete folder"; removeFolder.setAttribute("aria-label", "Delete " + name + " folder");
    removeFolder.hidden = name.toLowerCase() === "others";
    folderActions.append(colorLabel, rename, removeFolder);
    heading.append(folderName, element("span", "Drop materials here", "muted small"), folderActions);
    folder.append(heading, renameForm);

    const contents = element("div", "", "material-folder-contents");
    const inFolder = items.filter(item => item.folder === name);
    for (const item of inFolder) {
      const card = element("article", "", "material-item");
      card.draggable = true;
      card.dataset.id = item.id;
      if (item.topic) {
        const row = element("div", "", "material-topic-row");
        const topicColor = topicColors[item.topic.toLowerCase()] || "#254fc8";
        const label = element("span", item.topic, "material-topic-name");
        label.style.color = topicColor;
        const questionCount = element("span", item.questions + " questions", "material-question-count");
        const actions = element("span", "", "material-topic-actions");
        const palette = element("label", "🎨", "topic-palette-control");
        palette.title = "Change topic colour";
        const colorInput = element("input");
        colorInput.type = "color"; colorInput.value = topicColor;
        colorInput.setAttribute("aria-label", "Change the colour of the " + item.topic + " topic");
        colorInput.addEventListener("click", event => event.stopPropagation());
        colorInput.addEventListener("change", () => {
          topicColors[item.topic.toLowerCase()] = colorInput.value;
          try { localStorage.setItem("study-tutor-topic-colors:" + user.id, JSON.stringify(topicColors)); }
          catch { /* colour lasts for this visit only */ }
          for (const topicLabel of document.querySelectorAll(".material-topic-name")) {
            if (topicLabel.textContent.toLowerCase() === item.topic.toLowerCase()) topicLabel.style.color = colorInput.value;
          }
          fillTopicColorSelect(); renderPracticeTopicBrowser(); refreshFavorites(); renderMistakes();
        });
        palette.append(colorInput);
        const edit = action("✎", () => startTopicRename(row, item.topic, topicColor), "folder-icon-button folder-topic-rename");
        edit.title = "Rename topic"; edit.setAttribute("aria-label", "Rename the " + item.topic + " topic");
        actions.append(palette, edit);
        const remove = action("", () => showInlineDelete(card, "Delete this file and its quiz questions?", async () => {
          await api("material-delete?" + new URLSearchParams({ id: item.id }), post());
          await Promise.all([refreshMaterials(), refreshBank(), refreshProgress()]);
          await refreshFavorites();
          toast("Material and its questions deleted.");
        }), "folder-icon-button folder-remove");
        setTrashIcon(remove);
        remove.title = "Delete material"; remove.setAttribute("aria-label", "Delete " + item.title);
        actions.append(remove);
        row.append(label, ...(item.questions > 0 ? [questionCount] : []), actions);
        card.append(row);
      }
      card.append(element("strong", item.title));
      if (!item.topic && item.questions > 0) card.append(element("span", item.questions + " questions", "material-question-count"));
      if (!item.topic) {
        const remove = action("", () => showInlineDelete(card, "Delete this file and its quiz questions?", async () => {
          await api("material-delete?" + new URLSearchParams({ id: item.id }), post());
          await Promise.all([refreshMaterials(), refreshBank(), refreshProgress()]); await refreshFavorites();
          toast("Material and its questions deleted.");
        }), "button ghost small-button icon-button");
        setTrashIcon(remove);
        remove.title = "Delete material"; remove.setAttribute("aria-label", "Delete " + item.title); card.append(remove);
      }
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

function fillMaterialQuizFolderChoices(items, folderData) {
  const folders = (folderData || []).map(folderNameOf).filter(Boolean);
  if (!folders.some(name => name.toLowerCase() === "others")) folders.push("Others");
  const materialFolders = folders.filter(name => items.some(item =>
    String(item.folder || "").toLowerCase() === name.toLowerCase() && String(item.topic || "").trim()));
  for (const id of ["material-quiz-folder", "generated-quiz-folder"]) {
    const select = byId(id);
    const previous = select.value;
    const choices = id === "material-quiz-folder" ? materialFolders : folders;
    select.replaceChildren();
    if (!choices.length) {
      const empty = element("option", "No saved materials"); empty.value = ""; empty.disabled = true; select.append(empty);
    }
    for (const name of choices) {
      const option = element("option", name); option.value = name; select.append(option);
    }
    select.value = choices.some(name => name.toLowerCase() === previous.toLowerCase())
      ? choices.find(name => name.toLowerCase() === previous.toLowerCase())
      : choices.find(name => name.toLowerCase() === "others") || choices[0] || "";
  }
  fillYouTubeFolderChoices(items, folderData);
  updateMaterialQuizTopics(items);
}

function fillYouTubeFolderChoices(items, folderData) {
  const folders = (folderData || []).map(folderNameOf).filter(name => name && items.some(item =>
    String(item.folder || "").toLowerCase() === name.toLowerCase() && String(item.topic || "").trim()));
  const select = byId("youtube-folder");
  const previous = select.value;
  select.replaceChildren();
  const placeholder = element("option", folders.length ? "Choose a folder" : "No saved topics");
  placeholder.value = "";
  select.append(placeholder);
  for (const name of folders) { const option = element("option", name); option.value = name; select.append(option); }
  select.value = folders.find(name => name.toLowerCase() === previous.toLowerCase()) || "";
  select.disabled = folders.length === 0;
  updateYouTubeTopics(items);
}

function updateYouTubeTopics(items = materialData.items || []) {
  const folder = byId("youtube-folder").value.toLowerCase();
  const select = byId("youtube-topic");
  const previous = select.value;
  const topics = [...new Set(items.filter(item => String(item.folder || "").toLowerCase() === folder)
    .map(item => String(item.topic || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  select.replaceChildren();
  const placeholder = element("option", topics.length ? "Choose a topic" : "No topics in this folder");
  placeholder.value = "";
  select.append(placeholder);
  for (const topic of topics) { const option = element("option", topic); option.value = topic; select.append(option); }
  select.value = topics.find(topic => topic.toLowerCase() === previous.toLowerCase()) || "";
  select.disabled = !topics.length;
  byId("youtube-topic-wrap").hidden = !folder;
  byId("youtube-refresh").disabled = !select.value && !byId("youtube-description").value.trim();
  byId("youtube-results").replaceChildren();
  byId("youtube-action-label").textContent = "Search YouTube";
  status("youtube-status");
}

function searchYouTubeVideos() {
  const topic = byId("youtube-topic").value;
  const description = byId("youtube-description").value.trim();
  if (!topic && !description) return;
  const searchUrl = "https://www.youtube.com/results?search_query="
    + encodeURIComponent([topic, description].filter(Boolean).join(" "));
  window.open(searchUrl, "_blank", "noopener,noreferrer");
  byId("youtube-action-label").textContent = "Search again";
  status("youtube-status", "YouTube search opened in a new tab. If it was blocked, use this link:");
  const search = element("a", "Open YouTube search", "youtube-fallback-link");
  search.href = searchUrl;
  search.target = "_blank";
  search.rel = "noopener noreferrer";
  byId("youtube-status").append(" ", search);
}

byId("youtube-folder").addEventListener("change", () => {
  byId("youtube-topic").value = "";
  updateYouTubeTopics();
});
byId("youtube-topic").addEventListener("change", () => {
  byId("youtube-refresh").disabled = !byId("youtube-topic").value && !byId("youtube-description").value.trim();
});
byId("youtube-description").addEventListener("input", () => {
  byId("youtube-action-label").textContent = "Search YouTube";
  byId("youtube-refresh").disabled = !byId("youtube-topic").value && !byId("youtube-description").value.trim();
});
byId("youtube-description").addEventListener("keydown", event => {
  if (event.key === "Enter") { event.preventDefault(); searchYouTubeVideos(); }
});
byId("youtube-refresh").addEventListener("click", searchYouTubeVideos);

function updateMaterialQuizTopics(items = materialData.items || []) {
  const folder = byId("material-quiz-folder").value;
  const select = byId("material-quiz-topic");
  const previous = select.value;
  const topics = [...new Set(items.filter(item => String(item.folder).toLowerCase() === folder.toLowerCase())
    .map(item => String(item.topic || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  select.replaceChildren();
  if (!topics.length) {
    const empty = element("option", "No topics in this folder"); empty.value = ""; select.append(empty);
  } else {
    for (const topic of topics) { const option = element("option", topic); option.value = topic; select.append(option); }
    select.value = topics.find(topic => topic.toLowerCase() === previous.toLowerCase()) || topics[0];
  }
  byId("generate-submit").disabled = !topics.length;
}

byId("material-quiz-folder").addEventListener("change", () => updateMaterialQuizTopics());

/* Rename a topic from inside its folder: the row turns into an input with
   Save and Cancel, and the change is applied to every material that uses it. */
function startTopicRename(row, topic, topicColor) {
  if (row.dataset.renaming === "true") return;
  row.dataset.renaming = "true";
  const label = row.querySelector(".material-topic-name");
  const questionCount = row.querySelector(".material-question-count");
  const actions = row.querySelector(".material-topic-actions");
  const form = element("form", "", "material-topic-rename-form");
  const input = element("input", "", "material-topic-rename-input");
  input.type = "text";
  input.value = topic;
  input.maxLength = 100;
  input.setAttribute("aria-label", "New name for the " + topic + " topic");
  const save = element("button", "Save", "button primary");
  save.type = "submit";
  const cancel = element("button", "Cancel", "button ghost");
  cancel.type = "button";
  form.append(input, save, cancel);
  row.replaceChildren(form);
  /* Keep the owning folder open so the inline editor stays in view. */
  row.closest("details")?.setAttribute("open", "");
  input.focus();
  input.select();

  function close() {
    row.dataset.renaming = "false";
    row.replaceChildren(...[label, questionCount, actions].filter(Boolean));
  }
  cancel.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); close(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    event.stopPropagation();
    const updated = input.value.trim();
    if (!updated) { input.focus(); toast("Enter a topic name.", "error"); return; }
    if (updated.toLowerCase() === topic.toLowerCase()) { close(); return; }
    save.disabled = true;
    try {
      const result = await api("topic-update?" + new URLSearchParams({ name: topic }),
        post(new URLSearchParams({ newName: updated })));
      const oldColor = topicColors[topic.toLowerCase()];
      delete topicColors[topic.toLowerCase()];
      if (oldColor) topicColors[updated.toLowerCase()] = oldColor;
      try { localStorage.setItem("study-tutor-topic-colors:" + user.id, JSON.stringify(topicColors)); }
      catch { /* colour lasts for this visit only */ }
      await refreshBank();
      await refreshMaterials();
      await refreshProgress();
      await refreshFavorites();
      renderMistakes();
      byId("topic-color-topic").value = result.newName;
      byId("topic-color-topic").dispatchEvent(new Event("change", { bubbles: true }));
      toast("Topic renamed to " + result.newName + ".");
    } catch (error) {
      save.disabled = false;
      toast(error.message, "error");
    }
  });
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

/* Remembers the topic picked inside each favourites folder. */
const favoriteFolderTopic = new Map();

async function refreshFavorites() {
  const result = await api("favorites");
  favoriteIds = Array.isArray(result.ids) ? result.ids.map(String) : [];
  const list = byId("favorite-list");
  list.replaceChildren();
  const saved = bankQuestions.filter(item => isFavorite(item.id));
  const activeTopic = [...favoriteFolderTopic.values()][0] || "";
  let visible = activeTopic
    ? saved.filter(item => String(item.topic || "").toLowerCase() === activeTopic.toLowerCase())
    : [];
  if (favoriteSort === "mcq" || favoriteSort === "fill") {
    visible.sort((a, b) => (Number(Array.isArray(b.options)) - Number(Array.isArray(a.options)))
      * (favoriteSort === "mcq" ? 1 : -1));
  } else visible.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));

  /* Folder -> topic browser, the same shape as every other topic page. */
  renderFavoriteTopicBrowser(saved);

  if (activeTopic) list.append(element("h3", activeTopic, "selected-topic-heading"));
  if (visible.length) for (const item of visible) list.append(bankCard(item));
  else if (!saved.length) list.append(element("p", "No saved questions yet.", "muted filter-empty"));
  const count = visible.length;
  status("favorites-status", count ? count + " saved question" + (count === 1 ? "" : "s") : "");
  byId("practice-favorites").disabled = !favoriteIds.length || Boolean(quiz);
  const favoriteOption = topicSelect.querySelector('option[value="' + FAVORITES_TOPIC + '"]');
  if (favoriteOption) favoriteOption.disabled = !favoriteIds.length;
  const selectedFavorites = topicSelect.value === FAVORITES_TOPIC;
  byId("start-practice").disabled = (selectedFavorites ? !favoriteIds.length : !selectedPracticeTopics.size) || Boolean(quiz);
  refreshAchievementDisplay();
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
  selectedPracticeTopics.clear();
  for (const option of topicSelect.options) option.selected = option.value === FAVORITES_TOPIC;
  syncPracticeTopicSelect();
  go("practice");
});

/* The folder -> topic browser above the favourites list. */
function renderFavoriteTopicBrowser(saved) {
  const host = byId("favorite-topic-browser");
  if (!host) return;
  const previousOpen = new Map([...host.querySelectorAll("details")].map(node => [node.dataset.folder, node.open]));
  host.replaceChildren();
  if (!saved.length) return;
  const groups = groupByFolder(saved.map(item => ({ topic: String(item.topic || "").trim(), item })));
  const tree = element("div", "", "folder-tree");
  for (const group of groups) {
    const details = element("details", "", "folder-tree-node");
    details.dataset.folder = group.folder;
    details.open = previousOpen.has(group.folder) ? previousOpen.get(group.folder) : false;
    details.addEventListener("toggle", () => {
      if (details.open || !favoriteFolderTopic.has(group.folder)) return;
      favoriteFolderTopic.clear();
      refreshFavorites().catch(error => status("favorites-status", error.message, true));
    });
    const summary = element("summary", "", "folder-tree-summary");
    summary.append(element("span", group.folder, "folder-tree-name"));
    const topicsInGroup = [...new Set(group.items.map(entry => String(entry.topic || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    summary.append(element("span", topicsInGroup.length + (topicsInGroup.length === 1 ? " topic" : " topics"), "folder-tree-count"));
    details.append(summary);
    const body = element("div", "", "folder-tree-topics");
    for (const topic of topicsInGroup) {
      const chip = action(topic, () => setFavoriteTopic(group.folder, topic), "folder-tree-topic folder-topic-chip");
      chip.dataset.topic = topic;
      chip.setAttribute("aria-pressed", String((favoriteFolderTopic.get(group.folder) || "").toLowerCase() === topic.toLowerCase()));
      styleTopicPill(chip, topic);
      body.append(chip);
    }
    details.append(body);
    tree.append(details);
  }
  host.append(tree);
}

async function setFavoriteTopic(folder, topic) {
  const wasSelected = (favoriteFolderTopic.get(folder) || "").toLowerCase() === topic.toLowerCase();
  favoriteFolderTopic.clear();
  if (topic && !wasSelected) favoriteFolderTopic.set(folder, topic);
  await refreshFavorites();
  const browserNode = byId("favorite-topic-browser")?.querySelector('details[data-folder="' + CSS.escape(folder) + '"]');
  if (browserNode) browserNode.open = true;
}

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
  if (topicSelect.value === FAVORITES_TOPIC) selectedPracticeTopics.clear();
  else for (const option of topicSelect.selectedOptions) {
    if (option.value !== FAVORITES_TOPIC) selectedPracticeTopics.add(option.value);
  }
  syncPracticeTopicSelect();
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
  /* The materials page no longer shows the question bank card. */
  if (!bank) return;
  bank.replaceChildren();
  const visible = visibleBankQuestions();
  for (const item of visible) bank.append(bankCard(item));
  if (!visible.length) {
    const message = bankQuestions.length
      ? (bankQuery.trim() ? "No questions match your search." : "No questions for this topic.")
      : "No questions yet. Add material to generate your first quiz.";
    bank.append(element("p", message, "muted filter-empty"));
  }
  const countNode = byId("bank-count");
  if (countNode) countNode.textContent = bankQuestions.length
    ? visible.length + " of " + bankQuestions.length + " question" + (bankQuestions.length === 1 ? "" : "s")
    : "";
  status("bank-status");
}

byId("bank-topic-filter")?.addEventListener("change", event => {
  bankTopic = event.currentTarget.value;
  renderBank();
});

byId("bank-search")?.addEventListener("input", event => {
  bankQuery = event.currentTarget.value;
  renderBank();
});

byId("bank-sort")?.addEventListener("change", event => {
  bankSort = event.currentTarget.value;
  renderBank();
});

/* ------------------------------------------------------------------ */
/* Progress, focus areas, history and mistake notebook                 */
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

/* Remembers which topic is open inside each mistake folder so the chip row and
   the cards stay in sync while the student searches or sorts. */
const mistakeFolderTopic = new Map();

function renderMistakes() {
  const allMistakes = allMistakeEntries();

  /* The topic picker is a folder -> topic browser, matching the practice page:
     open a folder, then click one of its topics below it. */
  renderMistakeTopicBrowser(allMistakes);

  const list = byId("mistake-list");
  list.replaceChildren();
  const activeTopic = [...mistakeFolderTopic.values()][0] || "";
  const ordered = activeTopic
    ? allMistakes.filter(item => item.topic.toLowerCase() === activeTopic.toLowerCase())
    : [];
  if (mistakeSort === "mcq" || mistakeSort === "fill") {
    ordered.sort((a, b) => {
      const aMcq = Array.isArray(bankQuestions.find(question => question.prompt === a.mistake.prompt)?.options);
      const bMcq = Array.isArray(bankQuestions.find(question => question.prompt === b.mistake.prompt)?.options);
      return (Number(bMcq) - Number(aMcq)) * (mistakeSort === "mcq" ? 1 : -1);
    });
  }

  if (!allMistakes.length || !ordered.length) {
    list.append(element("p", !allMistakes.length
      ? "Missed questions will appear here after a quiz."
      : activeTopic ? "No mistakes for this topic. Nice work." : "Choose a folder, then a topic to review mistakes.", "muted filter-empty"));
    status("mistake-status");
    return;
  }
  list.append(element("h3", activeTopic, "selected-topic-heading"));
  for (const item of ordered) list.append(mistakeCard(item.mistake, item.topic));
  status("mistake-status");
}

/* The folder -> topic browser above the mistake list. Topics are buttons laid
   out below the folder name, so picking one filters the cards under it. */
function renderMistakeTopicBrowser(entries) {
  const host = byId("mistake-topic-browser");
  if (!host) return;
  const previousOpen = new Map([...host.querySelectorAll("details")].map(node => [node.dataset.folder, node.open]));
  host.replaceChildren();
  if (!entries.length) {
    host.append(element("p", "Your topics appear here after your first quiz.", "muted small"));
    return;
  }
  const groups = groupByFolder(entries.map(entry => ({ topic: entry.topic, mistake: entry.mistake })));
  const tree = element("div", "", "folder-tree");
  for (const group of groups) {
    const details = element("details", "", "folder-tree-node");
    details.dataset.folder = group.folder;
    details.open = previousOpen.has(group.folder) ? previousOpen.get(group.folder) : false;
    details.addEventListener("toggle", () => {
      if (details.open || !mistakeFolderTopic.has(group.folder)) return;
      mistakeFolderTopic.clear();
      renderMistakes();
    });
    const summary = element("summary", "", "folder-tree-summary");
    summary.append(element("span", group.folder, "folder-tree-name"));
    const topicsInGroup = [...new Set(group.items.map(item => String(item.topic || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    summary.append(element("span", topicsInGroup.length + (topicsInGroup.length === 1 ? " topic" : " topics"), "folder-tree-count"));
    details.append(summary);
    const body = element("div", "", "folder-tree-topics");
    for (const topic of topicsInGroup) {
      const chip = action(topic, () => setMistakeTopic(group.folder, topic), "folder-tree-topic folder-topic-chip");
      chip.dataset.topic = topic;
      chip.setAttribute("aria-pressed", String((mistakeFolderTopic.get(group.folder) || "").toLowerCase() === topic.toLowerCase()));
      styleTopicPill(chip, topic);
      body.append(chip);
    }
    details.append(body);
    tree.append(details);
  }
  host.append(tree);
}

function setMistakeTopic(folder, topic) {
  const wasSelected = (mistakeFolderTopic.get(folder) || "").toLowerCase() === topic.toLowerCase();
  mistakeFolderTopic.clear();
  if (topic && !wasSelected) mistakeFolderTopic.set(folder, topic);
  renderMistakes();
  const browserNode = byId("mistake-topic-browser")?.querySelector('details[data-folder="' + CSS.escape(folder) + '"]');
  if (browserNode) browserNode.open = true;
}

byId("mistake-sort").addEventListener("change", event => {
  mistakeSort = event.currentTarget.value;
  renderMistakes();
});

function attemptReviewCard(attempt) {
  const card = element("article", "", "attempt-card");
  const row = element("div", "", "attempt-card-row");
  const reviewContent = element("div", "", "attempt-review-content");
  const heading = element("div", "", "attempt-review-heading");
  heading.append(element("strong", attempt.topic),
    element("span", attempt.score + " / " + attempt.total + " correct", "attempt-score"),
    element("span", "Answers", "muted small"));
  const completedAt = Number(attempt.completedAt);
  if (Number.isFinite(completedAt) && completedAt > 0) {
    const completedTime = new Date(completedAt);
    const completedLabel = element("time", "Completed " + completedTime.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }), "muted small attempt-completed");
    completedLabel.dateTime = completedTime.toISOString();
    heading.append(completedLabel);
  }
  reviewContent.append(heading);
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
  reviewContent.append(reviewList);
  const controls = element("div", "", "attempt-delete-controls");
  const remove = action("", () => { remove.hidden = true; approve.hidden = false; cancel.hidden = false; },
    "button ghost icon-button attempt-delete");
  setTrashIcon(remove);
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
  row.append(reviewContent, controls);
  card.append(row);
  return card;
}

function achievementContext() {
  return {
    materials: (materialData.items || []).length,
    exams: scheduleEvents.filter(item => item.type === "exam").length,
    plannedEvents: scheduleEvents.length,
    tutorTurns: tutorHistory.length,
    favorites: favoriteIds.length
  };
}

function studyStreak() {
  if (!user) return 0;
  const completed = new Set(localProfileList("study-tutor-study-days:" + user.id));
  const today = localDateKey(new Date());
  return currentWeekDates().filter(date => date <= today && completed.has(date)).length;
}

function currentWeekDates() {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const monday = new Date(today);
  monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + index);
    return localDateKey(date);
  });
}

const DAILY_WATER_CHECKPOINTS = [15, 30, 60].map(minutes => minutes * 60);
const DAILY_WATER_REWARDS = [
  { id: "water-15", onlineSeconds: DAILY_WATER_CHECKPOINTS[0], water: 1 },
  { id: "water-30", onlineSeconds: DAILY_WATER_CHECKPOINTS[1], water: 1 },
  { id: "water-60", onlineSeconds: DAILY_WATER_CHECKPOINTS[2], water: 1 }
];
const DAILY_TASKS = [
  { id: "check-in", title: "Daily check-in", xp: 5, food: 1 },
  { id: "one-quiz", title: "Complete 1 quiz", xp: 5, food: 1 },
  { id: "three-quizzes", title: "Complete 3 quizzes", xp: 10, food: 1 },
  { id: "topic-quiz", title: "Generate 1 Instant Topic Quiz with AI", xp: 5, food: 1 },
  { id: "perfect-score", title: "Get a perfect score", xp: 10, food: 1 },
  { id: "favorite-practice", title: "Practice favorite questions", xp: 5, food: 1 }
];
const WEEKLY_TASKS = [
  { id: "five-quizzes", title: "Complete 5 quizzes", target: 5, unit: "quizzes", xp: 25, food: 3 },
  { id: "three-study-days", title: "Study on 3 different days", target: 3, unit: "days", xp: 20, food: 2 },
  { id: "weekly-xp", title: "Earn 100 XP this week", target: 100, unit: "XP", xp: 20, food: 2 },
  { id: "ten-quizzes", title: "Complete 10 quizzes", target: 10, unit: "quizzes", xp: 40, food: 4 },
  { id: "three-perfect", title: "Get 3 perfect scores", target: 3, unit: "quizzes", xp: 30, food: 3 },
  { id: "favorite-three", title: "Practice Favorites 3 times", target: 3, unit: "sessions", xp: 25, food: 3 },
  { id: "topic-three", title: "Generate 3 Instant Topic Quizzes", target: 3, unit: "quizzes", xp: 25, food: 3 },
  { id: "three-hours", title: "Spend 3 hours online", target: 3 * 60 * 60, unit: "time", xp: 30, food: 3 }
];

function dailyTasksKey() {
  return user ? "scoreup-daily-tasks:" + user.id + ":" + localDateKey(new Date()) : "";
}

function readDailyTasks() {
  const fresh = { completedQuizzes: 0, generatedTopicQuiz: false, perfectScore: false, favoritePractice: false, checkedIn: false, claimed: [] };
  if (!user) return fresh;
  try {
    const saved = JSON.parse(localStorage.getItem(dailyTasksKey()) || "null");
    if (!saved || typeof saved !== "object") return fresh;
    return { ...fresh, ...saved, claimed: Array.isArray(saved.claimed) ? saved.claimed : [] };
  } catch { return fresh; }
}

function saveDailyTasks(state) {
  if (!user) return;
  try { localStorage.setItem(dailyTasksKey(), JSON.stringify(state)); } catch { /* daily goals remain available for this visit */ }
}

function xpTotalKey() { return user ? "scoreup-total-xp:" + user.id : ""; }
function xpByDayKey() { return user ? "scoreup-xp-by-day:" + user.id : ""; }

function readXpByDay() {
  if (!user) return {};
  try {
    const value = JSON.parse(localStorage.getItem(xpByDayKey()) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function totalXp() {
  if (!user) return 0;
  try { return Math.max(0, Number(localStorage.getItem(xpTotalKey())) || 0); } catch { return 0; }
}

function addXp(amount, refreshRewards = true) {
  if (!user) return;
  const earned = Math.max(0, Math.floor(Number(amount) || 0));
  if (!earned) return;
  try {
    localStorage.setItem(xpTotalKey(), String(totalXp() + earned));
    const days = readXpByDay();
    const today = localDateKey(new Date());
    days[today] = (Number(days[today]) || 0) + earned;
    localStorage.setItem(xpByDayKey(), JSON.stringify(days));
  } catch { /* XP remains visible for this visit if storage is unavailable */ }
  renderWeeklyXpChart();
  renderWeeklyTasks();
  if (refreshRewards) refreshAchievementDisplay();
}

function initializeXpFromAchievements(definitions, previouslyEarned) {
  if (!user) return;
  try {
    if (localStorage.getItem(xpTotalKey()) !== null) return;
    const seed = definitions.reduce((sum, item) => sum + (previouslyEarned.has(item.title) && item.earned ? item.points : 0), 0);
    localStorage.setItem(xpTotalKey(), String(seed));
    if (seed) {
      const days = readXpByDay();
      const today = localDateKey(new Date());
      days[today] = (Number(days[today]) || 0) + seed;
      localStorage.setItem(xpByDayKey(), JSON.stringify(days));
      renderWeeklyXpChart();
    }
  } catch { /* rewards still render if browser storage is unavailable */ }
}

function dailyTaskReady(id, state) {
  if (id === "check-in") return state.checkedIn;
  if (id === "one-quiz") return state.completedQuizzes >= 1;
  if (id === "three-quizzes") return state.completedQuizzes >= 3;
  if (id === "topic-quiz") return state.generatedTopicQuiz;
  if (id === "perfect-score") return state.perfectScore;
  if (id === "favorite-practice") return state.favoritePractice;
  return false;
}

function dailyTaskProgressText(id, state) {
  if (id === "check-in") return state.checkedIn ? "Checked in" : "Check in today";
  if (id === "one-quiz") return Math.min(state.completedQuizzes, 1) + " / 1 quiz";
  if (id === "three-quizzes") return Math.min(state.completedQuizzes, 3) + " / 3 quizzes";
  if (id === "topic-quiz") return state.generatedTopicQuiz ? "Generated" : "Create a topic quiz";
  if (id === "perfect-score") return state.perfectScore ? "Achieved" : "Get every answer right";
  if (id === "favorite-practice") return state.favoritePractice ? "Completed" : "Finish a Favorites quiz";
  return "";
}

function taskRewardSummary(task) {
  const rewards = [task.xp + " XP"];
  if (task.food) rewards.push(task.food + " pet food");
  if (task.water) rewards.push(task.water + " water");
  return rewards.join(" · ");
}

function setRewardTabNotification(kind, hasRewards) {
  const tab = byId("task-tab-" + kind);
  const dot = byId(kind + "-reward-dot");
  if (!tab || !dot) return;
  dot.hidden = !hasRewards;
  const label = kind === "daily" ? "Daily tasks" : kind === "weekly" ? "Weekly tasks" : "Online time";
  tab.setAttribute("aria-label", label + (hasRewards ? ", unclaimed rewards available" : ""));
}

function claimDailyTask(id) {
  const task = DAILY_TASKS.find(item => item.id === id);
  if (!task) return;
  const state = readDailyTasks();
  if (!dailyTaskReady(id, state) || state.claimed.includes(id)) return;
  state.claimed.push(id);
  saveDailyTasks(state);
  grantPetSupplies(task.food, task.water);
  addXp(task.xp);
  toast("+" + task.xp + " XP · +" + (task.food || 0) + " pet food" + (task.water ? " · +" + task.water + " water" : ""));
  renderDailyTasks();
  renderPet();
  renderOnlineTime();
}

function renderDailyTasks() {
  if (!user) return;
  const state = readDailyTasks();
  const claimed = new Set(state.claimed);
  const finishedCount = DAILY_TASKS.filter(task => claimed.has(task.id)).length;
  const done = finishedCount === DAILY_TASKS.length;
  setRewardTabNotification("daily", DAILY_TASKS.some(task => !claimed.has(task.id) && dailyTaskReady(task.id, state)));
  byId("daily-task-progress").hidden = done;
  byId("daily-task-count").hidden = done;
  byId("daily-task-list").hidden = done;
  byId("daily-task-complete").hidden = !done;
  byId("daily-task-progress").max = DAILY_TASKS.length;
  byId("daily-task-progress").value = finishedCount;
  byId("daily-task-count").textContent = finishedCount + " / " + DAILY_TASKS.length + " claimed";
  const host = byId("daily-task-list");
  host.replaceChildren();
  if (done) return;
  for (const task of DAILY_TASKS) {
    if (claimed.has(task.id)) continue;
    const ready = dailyTaskReady(task.id, state);
    const row = element("div", "", "daily-task-row" + (ready ? " is-ready" : ""));
    const info = element("div", "", "daily-task-info");
    info.append(element("strong", task.title), element("span", dailyTaskProgressText(task.id, state), "muted small"),
      element("span", taskRewardSummary(task), "task-reward-note"));
    const claim = element("button", "Claim", "daily-task-claim");
    claim.type = "button";
    claim.disabled = !ready;
    claim.addEventListener("click", () => claimDailyTask(task.id));
    row.append(info, claim);
    host.append(row);
  }
}

function claimDailyWaterReward(id) {
  const reward = DAILY_WATER_REWARDS.find(item => item.id === id);
  if (!reward || dailyOnlineSeconds() < reward.onlineSeconds) return;
  const state = readDailyTasks();
  if (state.claimed.includes(id)) return;
  state.claimed.push(id);
  saveDailyTasks(state);
  grantPetSupplies(0, reward.water);
  toast("+" + reward.water + " water collected 💧");
  renderPet();
  renderOnlineTime();
}

function ensureDailyCheckIn() {
  if (!user) return;
  const state = readDailyTasks();
  if (!state.checkedIn) {
    state.checkedIn = true;
    saveDailyTasks(state);
  }
}

function recordCompletedQuiz(result, practicedFavorites) {
  const state = readDailyTasks();
  state.completedQuizzes++;
  state.perfectScore = state.perfectScore || (Number(result.total) > 0 && Number(result.score) === Number(result.total));
  state.favoritePractice = state.favoritePractice || Boolean(practicedFavorites);
  saveDailyTasks(state);
  const weekly = readWeeklyTasks();
  weekly.completedQuizzes++;
  if (Number(result.total) > 0 && Number(result.score) === Number(result.total)) weekly.perfectQuizzes++;
  if (practicedFavorites) weekly.favoriteSessions++;
  saveWeeklyTasks(weekly);
  addXp(10);
  renderDailyTasks();
  renderWeeklyTasks();
}

function markTopicQuizGenerated() {
  const state = readDailyTasks();
  state.generatedTopicQuiz = true;
  saveDailyTasks(state);
  const weekly = readWeeklyTasks();
  weekly.generatedTopicQuizzes++;
  saveWeeklyTasks(weekly);
  renderDailyTasks();
  renderWeeklyTasks();
}

function dailyOnlineSeconds() {
  if (!user) return 0;
  try { return Math.max(0, Number(localStorage.getItem(dailyStudyTimeKey())) || 0); } catch { return 0; }
}

function weeklyTasksKey() {
  return user ? "scoreup-weekly-tasks:" + user.id + ":" + currentWeekDates()[0] : "";
}

function readWeeklyTasks() {
  const fresh = { completedQuizzes: 0, perfectQuizzes: 0, favoriteSessions: 0, generatedTopicQuizzes: 0, claimed: [] };
  if (!user) return fresh;
  try {
    const saved = JSON.parse(localStorage.getItem(weeklyTasksKey()) || "null");
    if (!saved || typeof saved !== "object") return fresh;
    return { ...fresh, ...saved, claimed: Array.isArray(saved.claimed) ? saved.claimed : [] };
  } catch { return fresh; }
}

function saveWeeklyTasks(state) {
  if (!user) return;
  try { localStorage.setItem(weeklyTasksKey(), JSON.stringify(state)); } catch { /* weekly goals remain available for this visit */ }
}

function weeklyTaskProgress(task, state) {
  if (task.id === "five-quizzes") return state.completedQuizzes;
  if (task.id === "three-study-days") {
    const week = new Set(currentWeekDates());
    return localProfileList("study-tutor-study-days:" + user.id).filter(date => week.has(date)).length;
  }
  if (task.id === "weekly-xp") {
    const earned = readXpByDay();
    return currentWeekDates().reduce((sum, date) => sum + Math.max(0, Number(earned[date]) || 0), 0);
  }
  if (task.id === "ten-quizzes") return state.completedQuizzes;
  if (task.id === "three-perfect") return state.perfectQuizzes;
  if (task.id === "favorite-three") return state.favoriteSessions;
  if (task.id === "topic-three") return state.generatedTopicQuizzes;
  if (task.id === "three-hours") {
    return currentWeekDates().reduce((sum, date) => {
      try { return sum + Math.max(0, Number(localStorage.getItem("scoreup-study-seconds:" + user.id + ":" + date)) || 0); }
      catch { return sum; }
    }, 0);
  }
  return 0;
}

function claimWeeklyTask(id) {
  const task = WEEKLY_TASKS.find(item => item.id === id);
  if (!task) return;
  const state = readWeeklyTasks();
  if (state.claimed.includes(id) || weeklyTaskProgress(task, state) < task.target) return;
  state.claimed.push(id);
  saveWeeklyTasks(state);
  grantPetSupplies(task.food, 0);
  addXp(task.xp);
  toast("+" + task.xp + " XP · +" + task.food + " pet food");
  renderWeeklyTasks();
  renderPet();
}

function renderWeeklyTasks() {
  if (!user || !byId("weekly-task-list")) return;
  const state = readWeeklyTasks();
  const claimed = new Set(state.claimed);
  const completed = WEEKLY_TASKS.filter(task => claimed.has(task.id)).length;
  const done = completed === WEEKLY_TASKS.length;
  setRewardTabNotification("weekly", WEEKLY_TASKS.some(task => !claimed.has(task.id) && weeklyTaskProgress(task, state) >= task.target));
  const progress = byId("weekly-task-progress");
  progress.max = WEEKLY_TASKS.length;
  progress.value = completed;
  progress.hidden = done;
  byId("weekly-task-count").hidden = done;
  byId("weekly-task-list").hidden = done;
  byId("weekly-task-complete").hidden = !done;
  byId("weekly-task-count").textContent = completed + " / " + WEEKLY_TASKS.length + " claimed";
  byId("weekly-task-period").textContent = "Resets Monday";
  const host = byId("weekly-task-list");
  host.replaceChildren();
  if (done) return;
  for (const task of WEEKLY_TASKS) {
    if (claimed.has(task.id)) continue;
    const value = weeklyTaskProgress(task, state);
    const ready = value >= task.target;
    const row = element("div", "", "daily-task-row" + (ready ? " is-ready" : ""));
    const info = element("div", "", "daily-task-info");
    const progressText = task.unit === "XP" ? Math.min(value, task.target) + " / " + task.target + " XP"
      : task.unit === "time" ? formatOnlineDuration(Math.min(value, task.target)) + " / " + formatOnlineDuration(task.target)
        : Math.min(value, task.target) + " / " + task.target + " " + task.unit;
    info.append(element("strong", task.title), element("span", progressText, "muted small"),
      element("span", taskRewardSummary(task), "task-reward-note"));
    const claim = element("button", "Claim", "daily-task-claim");
    claim.type = "button";
    claim.disabled = !ready;
    claim.addEventListener("click", () => claimWeeklyTask(task.id));
    row.append(info, claim);
    host.append(row);
  }
}

let onlineWaterRenderKey = "";
let onlineWaterNoticeKey = "";
let onlineWaterNoticed = new Set();

/** Announces newly unlocked daily water rewards once per account and date. */
function announceReadyWaterRewards(dailySeconds, claimed) {
  if (!user) return;
  const noticeKey = "scoreup-water-noticed:" + user.id + ":" + localDateKey(new Date());
  if (noticeKey !== onlineWaterNoticeKey) {
    onlineWaterNoticeKey = noticeKey;
    onlineWaterNoticed = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem(noticeKey) || "[]");
      if (Array.isArray(saved)) saved.forEach(id => onlineWaterNoticed.add(id));
    } catch { /* the in-memory record still prevents repeat notices this visit */ }
  }
  const newlyReady = DAILY_WATER_REWARDS.filter(reward => dailySeconds >= reward.onlineSeconds
    && !claimed.has(reward.id) && !onlineWaterNoticed.has(reward.id));
  if (!newlyReady.length) return;
  newlyReady.forEach(reward => onlineWaterNoticed.add(reward.id));
  try { localStorage.setItem(noticeKey, JSON.stringify([...onlineWaterNoticed])); }
  catch { /* the in-memory record still prevents repeat notices this visit */ }
  const water = newlyReady.reduce((total, reward) => total + reward.water, 0);
  const message = newlyReady.length === 1
    ? "Water reward ready! Collect +" + water + " water in Daily tasks → Online time 💧"
    : newlyReady.length + " water rewards are ready! Collect +" + water + " water in Daily tasks → Online time 💧";
  toast(message);
}

function renderOnlineTime() {
  if (!user || !byId("pet-daily-online-time")) return;
  const daily = dailyOnlineSeconds();
  const lifetime = lifetimeOnlineSeconds();
  const milestoneIndex = updateLifetimeOnlineRewards(lifetime);
  const previous = onlineMilestoneSeconds(milestoneIndex);
  const next = onlineMilestoneSeconds(milestoneIndex + 1);
  byId("pet-daily-online-time").textContent = formatOnlineDuration(daily);
  byId("pet-total-online-time").textContent = formatOnlineDuration(lifetime);
  byId("online-milestone-next").textContent = "Next at " + formatOnlineDuration(next);
  byId("online-milestone-progress").max = Math.max(1, next - previous);
  byId("online-milestone-progress").value = Math.max(0, Math.min(next - previous, lifetime - previous));
  byId("online-milestone-progress-copy").textContent = formatOnlineDuration(Math.max(0, lifetime - previous))
    + " / " + formatOnlineDuration(next - previous) + " toward the next checkpoint";

  const waterHost = byId("online-water-checkpoints");
  if (!waterHost) return;
  const claimed = new Set(readDailyTasks().claimed);
  announceReadyWaterRewards(daily, claimed);
  setRewardTabNotification("online", DAILY_WATER_REWARDS.some(reward => daily >= reward.onlineSeconds && !claimed.has(reward.id)));
  const waterRenderKey = localDateKey(new Date()) + "|" + Math.floor(daily / 60) + "|"
    + DAILY_WATER_REWARDS.map(reward => claimed.has(reward.id) ? "1" : "0").join("");
  if (waterRenderKey === onlineWaterRenderKey) return;
  onlineWaterRenderKey = waterRenderKey;
  waterHost.replaceChildren();
  for (const reward of DAILY_WATER_REWARDS) {
    const row = element("div", "", "online-water-checkpoint");
    const detail = element("div", "", "online-water-checkpoint-detail");
    const ready = daily >= reward.onlineSeconds;
    const isClaimed = claimed.has(reward.id);
    detail.append(element("strong", formatOnlineDuration(reward.onlineSeconds)),
      element("span", isClaimed ? "Collected" : ready ? "+" + reward.water + " water ready" : formatOnlineDuration(daily) + " / " + formatOnlineDuration(reward.onlineSeconds), "muted small"));
    if (ready && !isClaimed) {
      const claim = element("button", "Collect 💧", "online-water-collect");
      claim.type = "button";
      claim.addEventListener("click", () => claimDailyWaterReward(reward.id));
      row.append(detail, claim);
    } else {
      const badge = element("span", isClaimed ? "✓" : "🔒", "online-water-checkpoint-badge");
      badge.setAttribute("aria-label", isClaimed ? "Water collected" : "Water reward locked");
      row.append(detail, badge);
    }
    waterHost.append(row);
  }
}

function onlineMilestoneSeconds(index) {
  if (index <= 0) return 0;
  if (index === 1) return 30 * 60;
  if (index === 2) return 60 * 60;
  return (index - 1) * 60 * 60;
}

function onlineMilestoneIndexAt(seconds) {
  let index = 0;
  while (seconds >= onlineMilestoneSeconds(index + 1)) index++;
  return index;
}

function onlineMilestoneStorageKey() {
  return user ? "scoreup-online-reward-checkpoint:" + user.id : "";
}

function updateLifetimeOnlineRewards(seconds) {
  if (!user) return 0;
  const reached = onlineMilestoneIndexAt(seconds);
  try {
    const stored = localStorage.getItem(onlineMilestoneStorageKey());
    if (stored === null) {
      localStorage.setItem(onlineMilestoneStorageKey(), String(reached));
      return reached;
    }
    let index = Math.max(0, Math.floor(Number(stored) || 0));
    while (seconds >= onlineMilestoneSeconds(index + 1)) {
      index++;
      localStorage.setItem(onlineMilestoneStorageKey(), String(index));
      grantPetSupplies(0, 2);
      addXp(5);
      toast("Lifetime reward claimed · +5 XP · +2 water added 💧");
    }
    if (index > Math.max(0, Math.floor(Number(stored) || 0))) renderPet();
    return index;
  } catch { return reached; }
}

function petStorageKey() { return user ? "scoreup-pet:" + user.id : ""; }
function petNameStorageKey() { return user ? "scoreup-pet-name:" + user.id : ""; }

const PET_COSMETICS = [
  { id: "tier1-bowtie", name: "Bowtie", tier: "tier1", slot: "neck", cost: 18, icon: "🎀", color: "#ff83a7", accent: "#ffe4ec", style: "bowtie" },
  { id: "tier1-glasses", name: "Round glasses", tier: "tier1", slot: "face", cost: 20, icon: "🤓", color: "#51465e", style: "glasses" },
  { id: "tier1-leaf-hat", name: "Leaf hat", tier: "tier1", slot: "head", cost: 18, icon: "🍃", color: "#58a968", accent: "#b4e97a", style: "leaf" },
  { id: "tier1-scarf", name: "Scarf", tier: "tier1", slot: "neck", cost: 19, icon: "🧣", color: "#e95b62", accent: "#ffd56a", style: "scarf" },
  { id: "tier1-headband", name: "Headband", tier: "tier1", slot: "head", cost: 18, icon: "🌸", color: "#ff9fb4", accent: "#fff0d2", style: "headband" },
  { id: "tier1-pencil", name: "Pencil behind ear", tier: "tier1", slot: "head", cost: 20, icon: "✏️", color: "#ffc64f", accent: "#f05a55", style: "pencil" },
  { id: "tier1-socks", name: "Cozy socks", tier: "tier1", slot: "paws", cost: 19, icon: "🧦", color: "#a98be8", accent: "#fff", style: "socks" },
  { id: "tier1-flower-pin", name: "Flower pin", tier: "tier1", slot: "pin", cost: 18, icon: "🌼", color: "#ffcf55", accent: "#fff6d8", style: "flower" },
  { id: "tier2-hoodie", name: "Hoodie", tier: "tier2", slot: "body", cost: 24, icon: "🧥", color: "#e96b89", accent: "#ffe4ec", style: "hoodie" },
  { id: "tier2-sailor", name: "Sailor collar", tier: "tier2", slot: "neck", cost: 24, icon: "⚓", color: "#4584c5", accent: "#fff", style: "sailor" },
  { id: "tier2-wizard", name: "Wizard hat", tier: "tier2", slot: "head", cost: 26, icon: "🪄", color: "#6059a8", accent: "#ffe58a", style: "wizard" },
  { id: "tier2-headphones", name: "Headphones", tier: "tier2", slot: "head", cost: 28, icon: "🎧", color: "#6b65d9", accent: "#81f4ec", style: "headphones" },
  { id: "tier2-backpack", name: "Tiny backpack", tier: "tier2", slot: "back", cost: 27, icon: "🎒", color: "#f19b4b", accent: "#ffe2a8", style: "backpack" },
  { id: "tier2-apron", name: "Apron", tier: "tier2", slot: "body", cost: 25, icon: "🧑‍🍳", color: "#83cdb4", accent: "#fff5d8", style: "apron" },
  { id: "tier2-sweater", name: "Oversized sweater", tier: "tier2", slot: "body", cost: 26, icon: "🧶", color: "#9b8be8", accent: "#eeeaff", style: "sweater" },
  { id: "tier2-beret", name: "Beret", tier: "tier2", slot: "head", cost: 24, icon: "🧢", color: "#df5573", accent: "#ffd0da", style: "beret" },
  { id: "tier3-graduation", name: "Graduation cap & gown", tier: "tier3", slot: "set", cost: 32, icon: "🎓", color: "#6857a7", accent: "#f8dc78", style: "graduation" },
  { id: "tier3-astronaut", name: "Astronaut helmet", tier: "tier3", slot: "set", cost: 36, icon: "👩‍🚀", color: "#d9f2ff", accent: "#5cc9e8", style: "astronaut" },
  { id: "tier3-royal", name: "Royal crown & cape", tier: "tier3", slot: "set", cost: 34, icon: "👑", color: "#8952b5", accent: "#ffd34f", style: "royal" },
  { id: "tier3-gamer", name: "Gamer headset + RGB hoodie", tier: "tier3", slot: "set", cost: 36, icon: "🎮", color: "#6855cf", accent: "#65f6e6", style: "gamer" }
];
const PET_BACKGROUNDS = [
  { id: "background-meadow", name: "Willow farm", palette: { sky: ["#8fdcff", "#b7edff", "#d6f6ff"], sun: "#ffe082", hill: "#9bd98b", grass: "#6fc96f", deepGrass: "#5ebc63", tree: "#58b86a", trunk: "#81533b", flower: "#fff2a8" } },
  { id: "background-sunset", name: "Peach sunset", palette: { sky: ["#ffad91", "#ffd0a5", "#ffe8bd"], sun: "#ff765a", hill: "#d99077", grass: "#7bbd75", deepGrass: "#639e68", tree: "#4d9561", trunk: "#795044", flower: "#ffe68a" } },
  { id: "background-cherry", name: "Cherry blossom", palette: { sky: ["#a8dfff", "#d5f0ff", "#f8e7f2"], sun: "#fff0a3", hill: "#c4c2dc", grass: "#88cc8b", deepGrass: "#67ac7b", tree: "#ee9fbd", trunk: "#805b58", flower: "#ffdfec" } },
  { id: "background-snow", name: "Snowy morning", palette: { sky: ["#8fc9ee", "#c2e6f7", "#eaf7ff"], sun: "#fff1bd", hill: "#c5dced", grass: "#e7f4fa", deepGrass: "#d0e8f3", tree: "#7bb7ae", trunk: "#7f6657", flower: "#fff" }, snow: true },
  { id: "background-night", name: "Starry night", palette: { sky: ["#182449", "#2e416b", "#53658a"], sun: "#fff0a8", hill: "#56658b", grass: "#526f6c", deepGrass: "#3d5c5d", tree: "#416d68", trunk: "#594d62", flower: "#f5d3a3" }, stars: true },
  { id: "background-starlight", name: "Starry dream", palette: { sky: ["#29204e", "#504375", "#8878a6"], sun: "#ffe6a3", hill: "#87759f", grass: "#718c83", deepGrass: "#58766f", tree: "#6d8278", trunk: "#634f63", flower: "#ffe7a5" }, stars: true }
];
const PET_LOCATIONS = [
  { id: "home", name: "Pip's Home", icon: "⌂", subtitle: "Rest inside", description: "Pip's cosy home", prop: "Ring the doorbell", propIcon: "🔔", propDescription: "Give the little brass bell a ring.", message: "Ding-dong! I'm home! 🏠", action: "nap", actionLabel: "Take a nap", actionIcon: "💤", actionMessage: "That was a lovely little rest 💤", point: [107, 66], mapX: 300, mapY: 153, labelY: 122 },
  { id: "front-yard", name: "Front Yard", icon: "⌂", subtitle: "By the gate", description: "The sunny front yard", prop: "Check the mailbox", propIcon: "📮", propDescription: "A tiny letter is waiting by the gate.", message: "A letter for me! Thanks for checking the mailbox! 💌", action: "fetch", actionLabel: "Play fetch", actionIcon: "🎾", actionMessage: "Ready, set, fetch! ⚾", point: [133, 83], mapX: 300, mapY: 237, labelY: 204 },
  { id: "back-garden", name: "Back Garden", icon: "✿", subtitle: "Flowers & herbs", description: "The flower beds behind the house", prop: "Use the watering can", propIcon: "🪴", propDescription: "Help the flowers perk up with a little water.", message: "The flowers look so happy now! 🌷", action: "ladybugs", actionLabel: "Find ladybugs", actionIcon: "🐞", actionMessage: "I found a tiny ladybug hiding under a leaf! 🐞", point: [126, 91], mapX: 300, mapY: 39, labelY: 17 },
  { id: "pond", name: "Pond", icon: "≈", subtitle: "Koi fish", description: "A quiet pond just beyond the garden", prop: "Wave to the koi", propIcon: "🐟", propDescription: "The koi are waiting for a friendly hello.", message: "The koi made a little splash just for me! 🐟", action: "swim", actionLabel: "Go swimming", actionIcon: "🏊", actionMessage: "Splash! The pond is just right for a swim! 🏊", point: [113, 81], mapX: 96, mapY: 89, labelY: 58 },
  { id: "orchard", name: "Orchard", icon: "♧", subtitle: "Apple trees", description: "Pip's small apple orchard", prop: "Shake the apple tree", propIcon: "🍎", propDescription: "Give the apple tree a gentle shake.", message: "Plop! An apple fell right beside me! 🍎", action: "pick-apple", actionLabel: "Pick an apple", actionIcon: "🍎", actionMessage: "This apple is perfectly ripe! 🍎", point: [119, 55], mapX: 504, mapY: 87, labelY: 55 }
];
const DEFAULT_PET_COSMETICS = ["background-meadow"];
const PET_EQUIP_SLOTS = ["body", "head", "face", "neck", "paws", "pin", "back", "set"];
let petShopFilter = "all";
let petShopRenderKey = "";
let petVisualState = null;
let petSpeechOwnerId = "";
let petSceneMomentKey = "";
let petCareAction = "";
let petCareActionUntil = 0;
let petLocationPropId = "";
let petLocationPropUntil = 0;
let petActivity = "";
let petActivityLocation = "";
let petActivityStartedAt = 0;
let petActivityUntil = 0;
let petTravel = null;
let petMapWalking = false;

function readPetState() {
  const fresh = {
    name: "Pip", food: 0, water: 0, happiness: 80, happinessProgressSeconds: 0, coins: 0,
    coinProgressSeconds: 0, pettingCooldownSeconds: 0, ownedCosmetics: DEFAULT_PET_COSMETICS.slice(),
    equippedCosmetics: {}, background: "background-meadow", location: "home"
  };
  if (!user) return fresh;
  try {
    const savedName = localStorage.getItem(petNameStorageKey());
    const saved = JSON.parse(localStorage.getItem(petStorageKey()) || "null");
    if (!saved || typeof saved !== "object") {
      return { ...fresh, name: String(savedName || fresh.name).trim().slice(0, 24) || fresh.name };
    }
    const knownIds = new Set([...PET_COSMETICS, ...PET_BACKGROUNDS].map(item => item.id));
    const owned = new Set(Array.isArray(saved.ownedCosmetics) ? saved.ownedCosmetics.filter(id => knownIds.has(id)) : []);
    DEFAULT_PET_COSMETICS.forEach(id => owned.add(id));
    const equippedCosmetics = {};
    const savedEquipment = saved.equippedCosmetics && typeof saved.equippedCosmetics === "object" ? saved.equippedCosmetics : {};
    for (const slot of PET_EQUIP_SLOTS) {
      const candidate = PET_COSMETICS.find(item => item.id === savedEquipment[slot] && item.slot === slot && owned.has(item.id));
      if (candidate) equippedCosmetics[slot] = candidate.id;
    }
    const legacyMap = {
      "outfit-berry": "tier2-hoodie", "outfit-mint": "tier2-apron", "outfit-lavender": "tier2-sweater",
      "outfit-cloud": "tier2-hoodie", "outfit-starlight": "tier3-graduation", "outfit-sailor": "tier2-sailor",
      "hat-berry": "tier2-beret", "hat-daisy": "tier1-flower-pin", "hat-crown": "tier3-royal",
      "hat-wizard": "tier2-wizard", "hat-bow": "tier1-bowtie", "hat-strawberry": "tier1-headband"
    };
    for (const oldId of Object.keys(legacyMap)) {
      const newId = legacyMap[oldId];
      if (Array.isArray(saved.ownedCosmetics) && saved.ownedCosmetics.includes(oldId)) owned.add(newId);
    }
    for (const [slot, oldId] of [["body", saved.outfit], ["head", saved.hat]]) {
      const newId = legacyMap[oldId];
      if (newId && owned.has(newId) && !equippedCosmetics.set) equippedCosmetics[slot] = newId;
    }
    const background = PET_BACKGROUNDS.some(item => item.id === saved.background) ? saved.background : fresh.background;
    const location = saved.location === "" ? "" : (PET_LOCATIONS.some(item => item.id === saved.location) ? saved.location : fresh.location);
    return {
      name: String(savedName || saved.name || fresh.name).trim().slice(0, 24) || fresh.name,
      food: Math.max(0, Math.floor(Number(saved.food) || 0)),
      water: Math.max(0, Math.floor(Number(saved.water) || 0)),
      happiness: Math.max(20, Math.min(100, Math.floor(Number(saved.happiness ?? fresh.happiness)))),
      happinessProgressSeconds: Math.max(0, Math.min(899, Math.floor(Number(saved.happinessProgressSeconds) || 0))),
      coins: Math.max(0, Math.floor(Number(saved.coins) || 0)),
      coinProgressSeconds: Math.max(0, Math.min(1799, Math.floor(Number(saved.coinProgressSeconds) || 0))),
      pettingCooldownSeconds: Math.max(0, Math.min(900, Math.floor(Number(saved.pettingCooldownSeconds) || 0))),
      ownedCosmetics: [...owned], equippedCosmetics, background, location
    };
  } catch { return fresh; }
}

function savePetState(state) {
  if (!user) return false;
  try {
    localStorage.setItem(petStorageKey(), JSON.stringify(state));
    localStorage.setItem(petNameStorageKey(), state.name || "Pip");
    return true;
  } catch { return false; }
}

function grantPetWelcomeBonus() {
  if (!user) return;
  const bonusKey = "scoreup-pet-welcome:" + user.id;
  try {
    if (localStorage.getItem(bonusKey) === "claimed") return;
    const pet = readPetState();
    pet.coins += 10;
    pet.water += 2;
    pet.happiness = 80;
    localStorage.setItem(petStorageKey(), JSON.stringify(pet));
    localStorage.setItem(bonusKey, "claimed");
    toast("Welcome bonus: +10 coins and +2 water 🪙💧");
  } catch { /* the welcome bonus is retried at the next new-account setup if storage is unavailable */ }
}

function grantPetSupplies(food = 0, water = 0) {
  const pet = readPetState();
  pet.food += Math.max(0, Math.floor(Number(food) || 0));
  pet.water += Math.max(0, Math.floor(Number(water) || 0));
  savePetState(pet);
}

function renderPet() {
  if (!user || !byId("pet-food-count")) return;
  const pet = readPetState();
  petVisualState = pet;
  if (petSpeechOwnerId !== user.id) {
    petSpeechOwnerId = user.id;
    byId("pet-speech").textContent = "Hi! I'm " + pet.name + ". Tap me to chat!";
  }
  byId("pet-stage").dataset.background = pet.background;
  byId("pet-stage").dataset.location = pet.location;
  byId("pet-name-display").textContent = pet.name;
  const nameInput = byId("pet-name-input");
  if (document.activeElement !== nameInput) nameInput.value = pet.name;
  byId("pet-food-count").textContent = pet.food;
  byId("pet-water-count").textContent = pet.water;
  byId("pet-shop-coin-count").textContent = pet.coins;
  byId("pet-happiness").value = pet.happiness;
  byId("pet-happiness-value").textContent = pet.happiness + "%";
  const mood = byId("pet-mood-status");
  const happyMode = pet.happiness >= 60;
  mood.textContent = happyMode ? "✨ Happy Mode: Coin Drops Active!" : "💧 Hungry or thirsty · coin drops paused";
  mood.classList.toggle("is-happy", happyMode);
  mood.classList.toggle("needs-care", !happyMode);
  const coinDrop = byId("pet-coin-drop");
  const liveElapsed = petActiveTickAt && user && !document.hidden
    ? Math.max(0, Math.min(MAX_ACTIVE_TICK_GAP_SECONDS, Math.floor((Date.now() - petActiveTickAt) / 1000))) : 0;
  const coinSeconds = Math.max(0, 30 * 60 - pet.coinProgressSeconds - liveElapsed);
  const coinTime = String(Math.floor(coinSeconds / 60)).padStart(2, "0") + ":" + String(coinSeconds % 60).padStart(2, "0");
  byId("pet-coin-countdown").textContent = coinTime;
  coinDrop.hidden = !happyMode;
  coinDrop.setAttribute("aria-label", "Next coin drop in " + coinTime.replace(":", " minutes ") + " seconds");
  byId("feed-pet").disabled = pet.food < 1;
  byId("water-pet").disabled = pet.water < 1;
  byId("pet-scene").setAttribute("aria-label", "Greet " + pet.name + ". Use Enter or Space to chat.");
  byId("pet-floating-button").setAttribute("aria-label", "Say hello to " + pet.name);
  const backgroundSelect = byId("pet-background-select");
  if (!backgroundSelect.options.length) {
    for (const scenery of PET_BACKGROUNDS) {
      const option = element("option", scenery.name);
      option.value = scenery.id;
      backgroundSelect.append(option);
    }
  }
  if (document.activeElement !== backgroundSelect) backgroundSelect.value = pet.background;
  renderPetSceneNavigation(pet.background);
  renderPetHomeMap(pet.location);
  byId("pet-scene-navigation").hidden = Boolean(pet.location);
  byId("pet-classic-scenes-toggle").textContent = pet.location ? "Use classic scenes" : "Return to home map";
  renderPetShop(pet);
}

function renderPetSceneNavigation(backgroundId) {
  const indicatorHost = byId("pet-scene-indicators");
  if (!indicatorHost) return;
  if (indicatorHost.childElementCount !== PET_BACKGROUNDS.length) {
    indicatorHost.replaceChildren();
    for (const scenery of PET_BACKGROUNDS) {
      const indicator = element("button", "", "pet-scene-indicator");
      indicator.type = "button";
      indicator.dataset.petScene = scenery.id;
      indicator.setAttribute("aria-label", "Show " + scenery.name + " scene");
      indicatorHost.append(indicator);
    }
  }
  const scenery = PET_BACKGROUNDS.find(item => item.id === backgroundId) || PET_BACKGROUNDS[0];
  byId("pet-scene-name").textContent = scenery.name;
  for (const indicator of indicatorHost.querySelectorAll("[data-pet-scene]")) {
    const active = indicator.dataset.petScene === scenery.id;
    indicator.classList.toggle("is-active", active);
    indicator.setAttribute("aria-pressed", String(active));
  }
}

/** Updates the home map markers and the unique prop for the selected place. */
function renderPetHomeMap(locationId) {
  const petName = readPetState().name;
  const selected = PET_LOCATIONS.find(item => item.id === locationId);
  byId("pet-neighbourhood-eyebrow").textContent = petName.toUpperCase() + "'S NEIGHBOURHOOD";
  byId("pet-home-map").setAttribute("aria-label", "Choose a place in " + petName + "'s home");
  for (const button of document.querySelectorAll("[data-pet-location]")) {
    const active = button.dataset.petLocation === (petTravel?.to || locationId);
    button.classList.toggle("is-active", active);
    button.classList.toggle("is-travel-target", Boolean(petTravel && active));
    button.setAttribute("aria-pressed", String(active));
    const place = PET_LOCATIONS.find(item => item.id === button.dataset.petLocation);
    if (place) {
      button.querySelector("strong").textContent = petLocationName(place, petName);
      button.style.left = (place.mapX / 600 * 100) + "%";
      button.style.top = (place.labelY / 270 * 100) + "%";
    }
  }
  byId("pet-location-current").textContent = petTravel
    ? "Walking to " + petLocationName(PET_LOCATIONS.find(item => item.id === petTravel.to), petName)
    : selected ? petLocationName(selected, petName) : "Classic scenery";
  byId("pet-location-description").textContent = selected
    ? (selected.id === "home" ? petName + "'s cosy home" : selected.description)
    : "Choose a place on the map to visit " + petName + "'s home.";
  byId("pet-home-place-name").textContent = petName + "'s Home";
  byId("pet-location-prop-description").textContent = selected ? selected.propDescription : "";
  const propButton = byId("pet-location-prop");
  propButton.hidden = !selected;
  propButton.disabled = Boolean(petTravel);
  const activityButton = byId("pet-location-play");
  activityButton.hidden = !selected;
  activityButton.disabled = Boolean(petTravel);
  byId("pet-scene-interactions").hidden = !selected;
  byId("pet-stage").classList.toggle("has-place-actions", Boolean(selected));
  if (selected) {
    propButton.textContent = selected.propIcon + "  " + selected.prop;
    activityButton.textContent = selected.actionIcon + "  " + selected.actionLabel;
  }
}

function petLocationName(place, petName = readPetState().name) {
  if (!place) return "next stop";
  return place.id === "home" ? petName + "'s Home" : place.name;
}

const PET_MAP_ROUTES = [["home", "front-yard"], ["home", "back-garden"], ["back-garden", "pond"], ["back-garden", "orchard"]];

/** Finds a connected route so Pip can walk along the paths instead of teleporting. */
function petMapRoute(fromId, toId) {
  const queue = [[fromId]];
  const seen = new Set([fromId]);
  while (queue.length) {
    const route = queue.shift();
    const last = route[route.length - 1];
    if (last === toId) return route;
    for (const edge of PET_MAP_ROUTES) {
      const next = edge[0] === last ? edge[1] : edge[1] === last ? edge[0] : "";
      if (next && !seen.has(next)) { seen.add(next); queue.push([...route, next]); }
    }
  }
  return [fromId, toId];
}

function petCosmeticEquipped(pet, item) { return pet.equippedCosmetics[item.slot] === item.id; }
function renderPetShop(pet) {
  const host = byId("pet-shop-grid");
  if (!host) return;
  const renderKey = [petShopFilter, pet.coins, pet.ownedCosmetics.join(","), JSON.stringify(pet.equippedCosmetics)].join("|");
  if (renderKey === petShopRenderKey) return;
  petShopRenderKey = renderKey;
  host.replaceChildren();
  const visibleItems = PET_COSMETICS.filter(item => petShopFilter === "all" || item.tier === petShopFilter);
  for (const item of visibleItems) {
    const owned = pet.ownedCosmetics.includes(item.id);
    const equipped = petCosmeticEquipped(pet, item);
    const card = element("article", "", "pet-shop-item" + (equipped ? " is-equipped" : ""));
    const preview = element("span", item.icon, "pet-shop-preview");
    if (item.color) preview.style.setProperty("--item-color", item.color);
    const copy = element("div", "", "pet-shop-item-copy");
    const tierName = item.tier === "tier1" ? "Tier 1 · Starter" : item.tier === "tier2" ? "Tier 2 · Outfit & prop" : "Tier 3 · Deluxe set";
    copy.append(element("strong", item.name), element("span", tierName + " · " + item.cost + " coins", "muted small"));
    const button = element("button", equipped ? "Wearing" : owned ? "Wear" : "Buy · " + item.cost + " 🪙", "pet-shop-action");
    button.type = "button";
    button.dataset.petCosmetic = item.id;
    button.disabled = equipped || (!owned && pet.coins < item.cost);
    card.append(preview, copy, button);
    host.append(card);
  }
}

for (const button of document.querySelectorAll("[data-pet-shop-filter]")) {
  button.addEventListener("click", () => {
    petShopFilter = button.dataset.petShopFilter;
    document.querySelectorAll("[data-pet-shop-filter]").forEach(filter => {
      const active = filter === button;
      filter.classList.toggle("is-active", active);
      filter.setAttribute("aria-pressed", String(active));
    });
    renderPet();
  });
}
byId("pet-background-select").addEventListener("change", event => {
  switchPetBackground(event.currentTarget.value);
});
byId("pet-home-map").addEventListener("click", event => {
  const button = event.target.closest("[data-pet-location]");
  if (!button) return;
  const place = PET_LOCATIONS.find(item => item.id === button.dataset.petLocation);
  if (!place) return;
  const pet = readPetState();
  if (petTravel || pet.location === place.id) return;
  const from = PET_LOCATIONS.some(item => item.id === pet.location) ? pet.location : "home";
  const route = petMapRoute(from, place.id);
  let distance = 0;
  for (let i = 1; i < route.length; i++) {
    const a = PET_LOCATIONS.find(item => item.id === route[i - 1]);
    const b = PET_LOCATIONS.find(item => item.id === route[i]);
    distance += Math.hypot(b.mapX - a.mapX, b.mapY - a.mapY);
  }
  petTravel = { from, to: place.id, route, startedAt: performance.now(), duration: Math.max(850, distance * 5.2) };
  byId("pet-location-current").textContent = "Walking to " + petLocationName(place, pet.name);
  renderPetHomeMap(pet.location);
});
byId("pet-classic-scenes-toggle").addEventListener("click", () => {
  const pet = readPetState();
  pet.location = pet.location ? "" : "home";
  savePetState(pet);
  renderPet();
});
byId("pet-location-prop").addEventListener("click", () => {
  const place = PET_LOCATIONS.find(item => item.id === readPetState().location);
  if (!place) return;
  petLocationPropId = place.id;
  petLocationPropUntil = performance.now() + 2200;
  byId("pet-location-prop").classList.add("is-activated");
  window.setTimeout(() => byId("pet-location-prop").classList.remove("is-activated"), 460);
  petReact(place.message);
});
byId("pet-location-play").addEventListener("click", () => {
  const place = PET_LOCATIONS.find(item => item.id === readPetState().location);
  if (!place || petTravel) return;
  petActivity = place.action;
  petActivityLocation = place.id;
  petActivityStartedAt = performance.now();
  petActivityUntil = petActivityStartedAt + (place.action === "swim" ? 6500 : 4200);
  petReact(place.actionMessage);
});
byId("pet-shop-grid").addEventListener("click", event => {
  const button = event.target.closest("[data-pet-cosmetic]");
  if (!button) return;
  const item = PET_COSMETICS.find(cosmetic => cosmetic.id === button.dataset.petCosmetic);
  if (!item) return;
  const pet = readPetState();
  const owned = pet.ownedCosmetics.includes(item.id);
  if (!owned) {
    if (pet.coins < item.cost) { toast("Keep your red panda happy to collect more coins.", "error"); return; }
    pet.coins -= item.cost;
    pet.ownedCosmetics.push(item.id);
  }
  if (item.slot === "set") pet.equippedCosmetics = { set: item.id };
  else {
    pet.equippedCosmetics.set = "";
    pet.equippedCosmetics[item.slot] = item.id;
  }
  savePetState(pet);
  renderPet();
  petReact(owned ? "This look is so cute! ✨" : "A new look! I love it! 💛");
});

const petSceneCanvas = byId("pet-scene");
const petBackgroundCanvas = byId("pet-background");
const petBackgroundTransitionCanvas = byId("pet-background-transition");
const petFloatingCanvas = byId("pet-floating-scene");
const quizPetReactionCanvas = byId("quiz-pet-reaction-canvas");
const quizPetReactionCard = byId("quiz-pet-reaction");
let quizPetReactionMood = "";
let quizPetReactionTimer = 0;
let petHovered = false;
let petFloatingJumpUntil = 0;
let petHappyUntil = 0;
let petFloatingSpeechTimer = 0;
let petSceneTransitionFrame = 0;
let petSceneTransitionTimer = 0;
let petSwipeStart = null;
let petSwipeSuppressClickUntil = 0;

/** Changes the saved scene and slides the outgoing scenery away in the travel direction. */
function switchPetBackground(backgroundId, forcedDirection = 0) {
  const nextIndex = PET_BACKGROUNDS.findIndex(item => item.id === backgroundId);
  const pet = readPetState();
  const currentIndex = PET_BACKGROUNDS.findIndex(item => item.id === pet.background);
  if (nextIndex < 0 || nextIndex === currentIndex) return;

  let direction = forcedDirection;
  if (!direction) {
    const forwardDistance = (nextIndex - currentIndex + PET_BACKGROUNDS.length) % PET_BACKGROUNDS.length;
    direction = forwardDistance <= PET_BACKGROUNDS.length / 2 ? 1 : -1;
  }

  // Finish an in-flight transition before capturing the current scene for the next one.
  window.cancelAnimationFrame(petSceneTransitionFrame);
  window.clearTimeout(petSceneTransitionTimer);
  petBackgroundTransitionCanvas.classList.remove("is-transitioning", "slides-left", "slides-right");
  petBackgroundTransitionCanvas.style.removeProperty("transform");
  petBackgroundTransitionCanvas.style.removeProperty("opacity");
  petBackgroundTransitionCanvas.hidden = true;
  drawPetCanvas(petBackgroundCanvas, performance.now(), true);

  const transitionContext = petBackgroundTransitionCanvas.getContext("2d");
  if (!transitionContext) return;
  transitionContext.clearRect(0, 0, petBackgroundTransitionCanvas.width, petBackgroundTransitionCanvas.height);
  transitionContext.drawImage(petBackgroundCanvas, 0, 0);

  pet.background = backgroundId;
  pet.location = "";
  savePetState(pet);
  renderPet();
  drawPetCanvas(petBackgroundCanvas, performance.now(), true);

  petBackgroundTransitionCanvas.hidden = false;
  petBackgroundTransitionCanvas.getBoundingClientRect();
  petSceneTransitionFrame = window.requestAnimationFrame(() => {
    petBackgroundTransitionCanvas.classList.add("is-transitioning", direction > 0 ? "slides-left" : "slides-right");
  });
  petSceneTransitionTimer = window.setTimeout(() => {
    petBackgroundTransitionCanvas.hidden = true;
    petBackgroundTransitionCanvas.classList.remove("is-transitioning", "slides-left", "slides-right");
  }, 460);
}

/** Keeps touch swipes and mouse drags available across the full scene stage. */
const petStage = byId("pet-stage");
petStage.addEventListener("pointerdown", event => {
  if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
  petSwipeStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
});
window.addEventListener("pointerup", event => {
  if (!petSwipeStart || petSwipeStart.pointerId !== event.pointerId) return;
  const deltaX = event.clientX - petSwipeStart.x;
  const deltaY = event.clientY - petSwipeStart.y;
  petSwipeStart = null;
  if (Math.abs(deltaX) < 48 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
  const currentIndex = PET_BACKGROUNDS.findIndex(item => item.id === petVisualState?.background);
  const direction = deltaX < 0 ? 1 : -1;
  const nextIndex = (currentIndex + direction + PET_BACKGROUNDS.length) % PET_BACKGROUNDS.length;
  petSwipeSuppressClickUntil = performance.now() + 450;
  event.preventDefault();
  switchPetBackground(PET_BACKGROUNDS[nextIndex].id, direction);
});
petStage.addEventListener("pointercancel", () => { petSwipeStart = null; });

byId("pet-scene-previous").addEventListener("click", () => {
  const currentIndex = PET_BACKGROUNDS.findIndex(item => item.id === petVisualState?.background);
  const nextIndex = (currentIndex - 1 + PET_BACKGROUNDS.length) % PET_BACKGROUNDS.length;
  switchPetBackground(PET_BACKGROUNDS[nextIndex].id, -1);
});
byId("pet-scene-next").addEventListener("click", () => {
  const currentIndex = PET_BACKGROUNDS.findIndex(item => item.id === petVisualState?.background);
  const nextIndex = (currentIndex + 1) % PET_BACKGROUNDS.length;
  switchPetBackground(PET_BACKGROUNDS[nextIndex].id, 1);
});
byId("pet-scene-indicators").addEventListener("click", event => {
  const indicator = event.target.closest("[data-pet-scene]");
  if (indicator) switchPetBackground(indicator.dataset.petScene);
});

function petReact(message, surface = "page") {
  const bubble = byId(surface === "floating" ? "pet-floating-speech" : "pet-speech");
  bubble.textContent = message;
  if (surface === "floating") petFloatingJumpUntil = performance.now() + 850;
  petHappyUntil = performance.now() + 1800;
  if (surface === "floating") {
    bubble.hidden = false;
    window.clearTimeout(petFloatingSpeechTimer);
    petFloatingSpeechTimer = window.setTimeout(() => { bubble.hidden = true; }, 3300);
  }
}

function advancePetActiveTime(now = Date.now(), flushHidden = false) {
  if (!user) return;
  if (document.hidden && !flushHidden) { petActiveTickAt = 0; return; }
  const elapsedSinceTick = petActiveTickAt ? Math.floor((now - petActiveTickAt) / 1000) : 0;
  const elapsed = elapsedSinceTick > MAX_ACTIVE_TICK_GAP_SECONDS ? 0 : Math.max(0, elapsedSinceTick);
  petActiveTickAt = now;
  if (!elapsed) return;
  const pet = readPetState();
  pet.pettingCooldownSeconds = Math.max(0, pet.pettingCooldownSeconds - elapsed);
  pet.happinessProgressSeconds += elapsed;
  while (pet.happinessProgressSeconds >= 15 * 60) {
    pet.happinessProgressSeconds -= 15 * 60;
    pet.happiness = Math.max(20, pet.happiness - 5);
  }
  let coinsFound = 0;
  if (pet.happiness >= 60) {
    pet.coinProgressSeconds += elapsed;
    while (pet.coinProgressSeconds >= 30 * 60) {
      pet.coinProgressSeconds -= 30 * 60;
      const drop = 1 + Math.floor(Math.random() * 3);
      pet.coins += drop;
      coinsFound += drop;
    }
  }
  savePetState(pet);
  if (coinsFound) {
    toast("Your happy red panda found " + coinsFound + " coins! 🪙");
    petHappyUntil = performance.now() + 2500;
  }
}

function petTalk(surface) {
  const pet = readPetState();
  const pettingReady = pet.pettingCooldownSeconds <= 0;
  if (pettingReady) {
    pet.happiness = Math.min(100, pet.happiness + 2);
    pet.pettingCooldownSeconds = 15 * 60;
    savePetState(pet);
    renderPet();
  }
  const lines = [
    "Hi! I'm " + pet.name + "! 🐾",
    "You've got this! One question at a time ✨",
    "Ready for a little study break?",
    "I'm cheering you on, " + (user?.name || "friend") + "!",
    "Let's learn something new together!",
    "Small steps grow into big wins 🌱",
    "I’m proud of you for showing up again!",
    "Take a breath, then try the next one 💛",
    "Every answer makes you stronger ✨",
    "You’re learning more than you think!",
    "Your future self is cheering for you!",
    "One tricky question can’t stop you 🐾",
    "Slow progress is still progress 🌼",
    "Look at you, building a great habit!",
    "Pause, stretch, and come back when you’re ready.",
    "Your focus is growing like a garden 🌷",
    "Let’s turn this little win into another!",
    "You can do hard things, one step at a time.",
    "I’ll be right here while you figure it out!",
    "A little practice today makes tomorrow easier."
  ];
  const previous = byId(surface === "floating" ? "pet-floating-speech" : "pet-speech").textContent;
  const choices = lines.filter(line => line !== previous);
  const message = choices[Math.floor(Math.random() * choices.length)];
  petReact(pettingReady ? "A happy pet! +2% 😊 " + message : message, surface);
}

function pixelRect(context, x, y, width, height, color) {
  context.fillStyle = color;
  context.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
}

function drawPixelCloud(context, x, y, shade = "#f4fdff") {
  pixelRect(context, x + 4, y, 12, 4, shade);
  pixelRect(context, x, y + 4, 24, 6, shade);
  pixelRect(context, x + 4, y + 10, 16, 3, shade);
  pixelRect(context, x + 2, y + 8, 20, 3, "#d6f4ff");
}

/** Draws one of Pip's connected home-property locations in the same pixel style as the pet. */
function drawPetHomeScene(context, time, location) {
  pixelRect(context, 0, 0, 160, 120, "#b8eaff");
  drawPixelCloud(context, 12 + Math.floor(time / 120) % 174 - 25, 12, "#f6fdff");
  if (location === "home") {
    pixelRect(context, 0, 0, 160, 73, "#f5dfb7"); pixelRect(context, 0, 72, 160, 4, "#a87957");
    pixelRect(context, 0, 76, 160, 44, "#b98254");
    for (let y = 82; y < 120; y += 12) pixelRect(context, 0, y, 160, 2, "#d49a62");
    pixelRect(context, 15, 26, 35, 34, "#86553c"); pixelRect(context, 19, 30, 27, 26, "#85d6ec");
    pixelRect(context, 31, 30, 3, 26, "#fff1cf"); pixelRect(context, 19, 41, 27, 3, "#fff1cf");
    pixelRect(context, 111, 29, 27, 45, "#794b38"); pixelRect(context, 115, 33, 19, 41, "#bb8152"); pixelRect(context, 122, 51, 3, 3, "#ffe58b");
    pixelRect(context, 66, 91, 30, 13, "#d2646d"); pixelRect(context, 70, 94, 22, 7, "#f6c17b");
    pixelRect(context, 140, 62, 4, 8, "#a77747"); pixelRect(context, 139, 59, 6, 5, "#f8d978");
  } else {
    pixelRect(context, 0, 39, 160, 39, "#8ecf78"); pixelRect(context, 0, 74, 160, 46, "#69bd68");
    pixelRect(context, 0, 73, 160, 5, "#a8dc7d");
    if (location === "front-yard") {
      pixelRect(context, 48, 20, 62, 43, "#f1cb93"); pixelRect(context, 44, 17, 70, 8, "#b85f49");
      pixelRect(context, 56, 32, 15, 15, "#87d5e9"); pixelRect(context, 85, 32, 14, 31, "#80503c");
      pixelRect(context, 74, 65, 15, 55, "#d3b27c"); pixelRect(context, 77, 67, 9, 53, "#ead4a5");
      pixelRect(context, 0, 105, 64, 4, "#8b603f"); pixelRect(context, 97, 105, 63, 4, "#8b603f");
      pixelRect(context, 17, 77, 5, 19, "#76513e"); pixelRect(context, 8, 65, 24, 17, "#45965b"); pixelRect(context, 11, 58, 18, 12, "#58aa67");
      pixelRect(context, 126, 78, 17, 15, "#8b4a43"); pixelRect(context, 129, 74, 11, 8, "#d65f56"); pixelRect(context, 131, 80, 7, 5, "#fff0c9");
      pixelRect(context, 136, 93, 3, 13, "#76513e");
    } else if (location === "back-garden") {
      pixelRect(context, 0, 39, 160, 6, "#8b6647");
      for (let x = 6; x < 160; x += 22) pixelRect(context, x, 36, 3, 14, "#9a714f");
      pixelRect(context, 13, 57, 45, 17, "#9c6845"); pixelRect(context, 16, 54, 39, 6, "#c68d58");
      pixelRect(context, 18, 61, 34, 5, "#5ea84f"); pixelRect(context, 19, 68, 7, 4, "#f68dab"); pixelRect(context, 34, 67, 8, 5, "#ffd56f"); pixelRect(context, 47, 66, 6, 5, "#fff3da");
      pixelRect(context, 102, 55, 39, 18, "#a36d47"); pixelRect(context, 105, 52, 33, 6, "#cc9360"); pixelRect(context, 111, 60, 18, 7, "#76bd55");
      pixelRect(context, 127, 81, 13, 11, "#4f8e5c"); pixelRect(context, 130, 77, 8, 6, "#73b878"); pixelRect(context, 134, 77, 2, 5, "#d6eef6");
      for (const [x, y, color] of [[71, 88, "#f79ab8"], [82, 78, "#fff0a2"], [94, 96, "#fff"]]) { pixelRect(context, x, y + 2, 3, 5, "#398951"); pixelRect(context, x - 1, y, 5, 3, color); }
    } else if (location === "pond") {
      pixelRect(context, 33, 54, 90, 42, "#647f65"); pixelRect(context, 38, 49, 80, 47, "#8a9b73");
      pixelRect(context, 43, 54, 69, 36, "#4cbbd4"); pixelRect(context, 49, 58, 57, 27, "#6bd0df");
      for (const [x, y] of [[43, 52], [61, 48], [92, 48], [108, 56], [115, 70], [103, 88], [72, 92], [48, 85], [37, 69]]) pixelRect(context, x, y, 8, 5, "#d9d4b4");
      pixelRect(context, 56, 66, 11, 4, "#63b95d"); pixelRect(context, 59, 63, 5, 3, "#8adb74");
      pixelRect(context, 84, 76, 9, 3, "#ee9867"); pixelRect(context, 91, 75, 4, 4, "#ee9867"); pixelRect(context, 86, 76, 2, 2, "#fff0d2");
      pixelRect(context, 16, 81, 4, 18, "#76513e"); pixelRect(context, 8, 69, 22, 17, "#45965b"); pixelRect(context, 12, 61, 16, 12, "#58aa67");
    } else if (location === "orchard") {
      for (const x of [24, 68, 118]) {
        pixelRect(context, x + 8, 66, 7, 39, "#81533b"); pixelRect(context, x, 47, 24, 25, "#399552");
        pixelRect(context, x + 4, 39, 17, 20, "#56ac5c"); pixelRect(context, x + 8, 35, 10, 13, "#6cbd64");
      }
      for (const [x, y] of [[29, 53], [41, 62], [76, 48], [86, 59], [126, 53], [135, 63]]) {
        pixelRect(context, x, y, 5, 6, "#dc5d4d"); pixelRect(context, x + 2, y - 2, 2, 2, "#4d8547");
      }
      pixelRect(context, 58, 96, 36, 10, "#946343"); pixelRect(context, 62, 99, 28, 5, "#d0644f");
    }
  }
}

/** Draws the connected top-down pixel map and animates Pip walking between places. */
function drawPetHomeMapArt(time) {
  const canvas = byId("pet-home-map-art");
  if (!canvas) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, 600, 270);
  pixelRect(context, 0, 0, 600, 270, "#83cb70");
  // Sparse ground details give the map a soft pixel texture without a loud checkerboard.
  for (let y = 12; y < 270; y += 34) for (let x = 14; x < 600; x += 38) {
    if ((x * 7 + y * 3) % 5 === 0) pixelRect(context, x, y, 4, 3, "#91d47b");
    if ((x * 5 + y * 11) % 7 === 0) pixelRect(context, x + 13, y + 9, 2, 2, "#e5e99a");
  }

  // Four little stepping-stone paths join the house, yard, garden, pond, and orchard.
  for (const [fromId, toId] of PET_MAP_ROUTES) {
    const from = PET_LOCATIONS.find(place => place.id === fromId);
    const to = PET_LOCATIONS.find(place => place.id === toId);
    const dx = to.mapX - from.mapX;
    const dy = to.mapY - from.mapY;
    const steps = Math.ceil(Math.hypot(dx, dy) / 17);
    for (let i = 0; i <= steps; i++) {
      const progress = i / steps;
      const x = from.mapX + dx * progress + Math.sin(progress * Math.PI) * (from.mapX === to.mapX ? 0 : (to.mapX > from.mapX ? -9 : 9));
      const y = from.mapY + dy * progress;
      pixelRect(context, x - 4, y - 3, 9, 6, "#b39164");
      pixelRect(context, x - 3, y - 3, 7, 4, "#e4d0a6");
    }
  }

  // Boundary fence and front gate.
  pixelRect(context, 8, 8, 584, 5, "#80553a"); pixelRect(context, 8, 8, 5, 254, "#80553a"); pixelRect(context, 587, 8, 5, 254, "#80553a");
  for (let x = 15; x < 285; x += 24) { pixelRect(context, x, 5, 4, 14, "#a9774d"); pixelRect(context, x, 253, 4, 13, "#a9774d"); }
  for (let x = 325; x < 590; x += 24) { pixelRect(context, x, 5, 4, 14, "#a9774d"); pixelRect(context, x, 253, 4, 13, "#a9774d"); }
  for (let y = 20; y < 250; y += 24) { pixelRect(context, 5, y, 14, 4, "#a9774d"); pixelRect(context, 581, y, 14, 4, "#a9774d"); }

  // Pond, stepping stones, and lily pads in the back-left corner.
  pixelRect(context, 48, 62, 98, 46, "#687c57"); pixelRect(context, 55, 57, 84, 54, "#d4c49b");
  pixelRect(context, 63, 63, 69, 42, "#56bcd1"); pixelRect(context, 69, 67, 56, 32, "#7bd4df");
  pixelRect(context, 77, 78, 15, 5, "#58a959"); pixelRect(context, 81, 74, 7, 4, "#8fd575");
  pixelRect(context, 102, 91, 12, 4, "#e8806a"); pixelRect(context, 111, 90, 4, 5, "#e8806a");
  for (const [x, y] of [[54, 67], [70, 56], [112, 57], [132, 73], [125, 99], [83, 108], [57, 95]]) pixelRect(context, x, y, 9, 6, "#eee1bd");

  // The rear flower and vegetable beds sit directly behind the cottage.
  pixelRect(context, 235, 22, 133, 49, "#79563b"); pixelRect(context, 240, 25, 123, 40, "#6db95f");
  pixelRect(context, 244, 29, 50, 14, "#a77650"); pixelRect(context, 300, 29, 56, 14, "#a77650");
  pixelRect(context, 248, 33, 42, 6, "#df82ac"); pixelRect(context, 304, 33, 48, 6, "#e5c45a");
  for (const [x, y, color] of [[249, 51, "#f48caf"], [263, 53, "#fff0a7"], [277, 50, "#fff"], [311, 51, "#f48caf"], [330, 52, "#fff0a7"], [347, 51, "#fff"]]) {
    pixelRect(context, x, y + 3, 3, 7, "#38874d"); pixelRect(context, x - 2, y, 7, 4, color);
  }
  pixelRect(context, 225, 18, 152, 3, "#9f704b");
  for (let x = 231; x < 377; x += 24) pixelRect(context, x, 14, 3, 10, "#9f704b");

  // A readable tiled cottage in the middle anchors the property.
  pixelRect(context, 245, 91, 111, 75, "#77503d"); pixelRect(context, 251, 94, 99, 65, "#f2d1a0");
  pixelRect(context, 240, 88, 121, 13, "#a94e43"); pixelRect(context, 249, 80, 103, 12, "#c25a48");
  pixelRect(context, 257, 84, 18, 7, "#df7960"); pixelRect(context, 287, 84, 18, 7, "#df7960"); pixelRect(context, 317, 84, 18, 7, "#df7960");
  pixelRect(context, 264, 111, 18, 15, "#7cc8d7"); pixelRect(context, 319, 111, 18, 15, "#7cc8d7");
  pixelRect(context, 271, 111, 3, 15, "#fff1cf"); pixelRect(context, 326, 111, 3, 15, "#fff1cf");
  pixelRect(context, 291, 124, 19, 35, "#80523a"); pixelRect(context, 304, 140, 3, 3, "#f4d374");
  pixelRect(context, 285, 158, 31, 6, "#d6bc8c"); pixelRect(context, 280, 164, 41, 6, "#e7d1a4");

  // Front yard gate, mailbox, apple orchard, and tiny shrubs.
  pixelRect(context, 274, 255, 50, 5, "#80553a"); pixelRect(context, 280, 251, 5, 15, "#a9774d"); pixelRect(context, 312, 251, 5, 15, "#a9774d");
  pixelRect(context, 360, 207, 8, 17, "#80553a"); pixelRect(context, 354, 199, 21, 14, "#cf6255"); pixelRect(context, 358, 201, 13, 6, "#fff0ca");
  for (const [x, y] of [[430, 63], [480, 58], [536, 68]]) {
    pixelRect(context, x + 9, y + 18, 7, 31, "#80543a"); pixelRect(context, x, y + 2, 26, 23, "#348c4c");
    pixelRect(context, x + 5, y - 4, 19, 19, "#53a957"); pixelRect(context, x + 9, y - 9, 12, 12, "#70bc61");
    for (const [ax, ay] of [[x + 5, y + 7], [x + 18, y + 14], [x + 12, y - 1]]) { pixelRect(context, ax, ay, 5, 6, "#dc5949"); pixelRect(context, ax + 2, ay - 2, 2, 2, "#477e42"); }
  }
  pixelRect(context, 390, 213, 32, 15, "#99623e"); pixelRect(context, 394, 210, 24, 6, "#cf8050");
  for (const [x, y] of [[38, 180], [126, 201], [457, 170], [552, 190], [202, 220], [395, 58]]) {
    pixelRect(context, x + 5, y + 8, 4, 9, "#43874b"); pixelRect(context, x, y, 14, 12, "#58a861");
  }

  let position = null;
  if (petTravel) {
    const route = petTravel.route.map(id => PET_LOCATIONS.find(place => place.id === id));
    const lengths = [];
    let totalLength = 0;
    for (let i = 1; i < route.length; i++) {
      const length = Math.hypot(route[i].mapX - route[i - 1].mapX, route[i].mapY - route[i - 1].mapY);
      lengths.push(length); totalLength += length;
    }
    const progress = Math.min(1, (time - petTravel.startedAt) / petTravel.duration);
    let distance = totalLength * progress;
    let segment = 0;
    while (segment < lengths.length - 1 && distance > lengths[segment]) distance -= lengths[segment++];
    const start = route[segment]; const end = route[segment + 1];
    const part = lengths[segment] ? Math.min(1, distance / lengths[segment]) : 1;
    position = { x: start.mapX + (end.mapX - start.mapX) * part, y: start.mapY + (end.mapY - start.mapY) * part };
    petMapWalking = true;
    if (progress >= 1) {
      const destination = petTravel.to;
      petTravel = null;
      petMapWalking = false;
      const pet = readPetState(); pet.location = destination;
      savePetState(pet); renderPet();
      const place = PET_LOCATIONS.find(item => item.id === destination);
      petReact("We made it to " + petLocationName(place, pet.name) + "! 🐾");
    }
  } else {
    petMapWalking = false;
    const place = PET_LOCATIONS.find(item => item.id === petVisualState?.location);
    if (place) position = { x: place.mapX, y: place.mapY };
  }
  if (position) {
    context.save();
    const scale = .19;
    context.translate(position.x - 80 * scale, position.y - 60 * scale);
    drawPixelRedPanda(context, time, scale, false);
    context.restore();
  }
}

function drawPixelLandscape(context, time, backgroundId) {
  const scenery = PET_BACKGROUNDS.find(item => item.id === backgroundId)
    || PET_BACKGROUNDS.find(item => item.id === "background-meadow");
  const palette = scenery.palette;
  pixelRect(context, 0, 0, 160, 120, palette.sky[1]);
  pixelRect(context, 0, 0, 160, 25, palette.sky[0]);
  pixelRect(context, 0, 25, 160, 25, palette.sky[1]);
  pixelRect(context, 0, 50, 160, 31, palette.sky[2]);
  const drift = Math.floor(time / 180) % 190;
  if (scenery.id === "background-night") {
    for (const [x, y] of [[14, 13], [35, 32], [51, 11], [68, 25], [94, 13], [111, 39], [145, 18], [153, 48], [25, 53], [129, 54]]) {
      const twinkle = (Math.floor(time / 500) + x + y) % 3;
      pixelRect(context, x, y, twinkle === 0 ? 3 : 2, twinkle === 0 ? 3 : 2, twinkle === 0 ? "#fff7c8" : "#cce8ff");
    }
    // Crescent moon and a shooting star that crosses the sky every few seconds.
    pixelRect(context, 126, 11, 14, 14, "#ffe9a4"); pixelRect(context, 132, 7, 13, 15, palette.sky[0]);
    const meteorPhase = time % 11000;
    if (meteorPhase < 2600) {
      const progress = meteorPhase / 2600;
      const meteorX = -8 + progress * 178;
      const meteorY = 12 + progress * 30;
      pixelRect(context, meteorX - 14, meteorY - 4, 15, 2, "#abcaff");
      pixelRect(context, meteorX - 8, meteorY - 2, 9, 2, "#d9eaff");
      pixelRect(context, meteorX, meteorY, 4, 4, "#fff9d7");
    }
  } else if (scenery.id === "background-starlight") {
    for (const [x, y] of [[10, 11], [31, 37], [48, 18], [74, 10], [92, 43], [116, 28], [150, 13], [142, 51], [22, 57]]) {
      pixelRect(context, x, y, 2, 2, (Math.floor(time / 700) + x) % 2 ? "#fff5ce" : "#d9ccff");
    }
    const aurora = Math.floor(time / 350) % 24;
    pixelRect(context, 2 + aurora, 26, 42, 2, "#74efd044");
    pixelRect(context, 20 + aurora, 31, 52, 2, "#8bd9ff40");
    pixelRect(context, 79 - aurora, 37, 58, 2, "#e19cff38");
    pixelRect(context, 119, 10, 14, 14, "#ffedba"); pixelRect(context, 126, 7, 13, 14, palette.sky[0]);
    pixelRect(context, 117, 28, 28, 2, "#d9ccff"); pixelRect(context, 124, 24, 2, 10, "#d9ccff");
  } else {
    pixelRect(context, 126, 14, 13, 13, palette.sun);
    pixelRect(context, 122, 18, 21, 5, palette.sun);
    pixelRect(context, 118, 21, 29, 3, "#fff4c250");
    const cloudShade = scenery.snow ? "#fff" : "#f4fdff";
    drawPixelCloud(context, (18 + drift) % 190 - 25, 20, cloudShade);
    if (scenery.id !== "background-sunset") drawPixelCloud(context, (104 + drift) % 205 - 30, 40, "#f8feff");
  }

  if (scenery.id === "background-meadow") {
    pixelRect(context, 0, 75, 55, 12, "#83bd72"); pixelRect(context, 36, 69, 66, 18, "#93ca78"); pixelRect(context, 99, 72, 61, 14, "#83bd72");
    pixelRect(context, 0, 85, 160, 35, palette.grass); pixelRect(context, 0, 89, 160, 4, palette.hill); pixelRect(context, 0, 108, 160, 12, palette.deepGrass);
    // Tiny cottage, orchard trees, stream, and fence make this the farm scene.
    pixelRect(context, 111, 60, 35, 24, "#725246"); pixelRect(context, 114, 64, 29, 18, "#e9b77e");
    pixelRect(context, 108, 61, 41, 4, "#65443e"); pixelRect(context, 112, 57, 33, 4, "#65443e"); pixelRect(context, 118, 53, 21, 4, "#65443e"); pixelRect(context, 124, 49, 11, 4, "#65443e");
    pixelRect(context, 117, 69, 8, 8, "#9de5ed"); pixelRect(context, 121, 69, 2, 8, "#725246"); pixelRect(context, 132, 70, 7, 12, "#875744"); pixelRect(context, 135, 75, 2, 2, "#ffe49a");
    pixelRect(context, 14, 72, 5, 16, palette.trunk); pixelRect(context, 5, 61, 23, 17, palette.tree); pixelRect(context, 9, 55, 16, 13, palette.tree); pixelRect(context, 2, 69, 9, 10, palette.tree);
    pixelRect(context, 0, 91, 45, 2, "#b98656"); pixelRect(context, 0, 97, 45, 2, "#b98656"); pixelRect(context, 8, 88, 3, 13, "#9a6849"); pixelRect(context, 29, 88, 3, 13, "#9a6849");
    pixelRect(context, 128, 91, 32, 2, "#b98656"); pixelRect(context, 128, 97, 32, 2, "#b98656"); pixelRect(context, 137, 88, 3, 13, "#9a6849"); pixelRect(context, 153, 88, 3, 13, "#9a6849");
    pixelRect(context, 4, 105, 28, 3, "#90634b"); pixelRect(context, 7, 102, 23, 3, "#aa7652"); pixelRect(context, 49, 103, 18, 4, "#5aa9ae"); pixelRect(context, 54, 100, 13, 3, "#7cc9c4"); pixelRect(context, 49, 107, 20, 2, "#3e897f");
    for (const [x, y, color] of [[37, 100, "#fff2a8"], [43, 111, "#f5a8bd"], [119, 105, "#fff2a8"], [125, 112, "#f5a8bd"], [21, 109, "#fff"], [145, 99, "#fff"]]) {
      pixelRect(context, x, y, 2, 5, "#398951"); pixelRect(context, x - 1, y - 2, 4, 3, palette.flower || color);
    }
  } else if (scenery.id === "background-sunset") {
    pixelRect(context, 0, 72, 160, 48, "#6c6c9c");
    pixelRect(context, 0, 64, 35, 21, "#b46e86"); pixelRect(context, 24, 56, 37, 29, "#bd7584"); pixelRect(context, 53, 69, 38, 17, "#c78188");
    pixelRect(context, 89, 58, 34, 28, "#ad6d89"); pixelRect(context, 117, 67, 43, 20, "#bd7584");
    pixelRect(context, 0, 85, 160, 35, "#745e89"); pixelRect(context, 0, 96, 160, 24, "#554c78");
    pixelRect(context, 117, 16, 15, 15, "#ff835d"); pixelRect(context, 112, 20, 25, 6, "#ff835d");
    pixelRect(context, 72, 89, 13, 4, "#e7b16d"); pixelRect(context, 76, 93, 10, 5, "#e7b16d"); pixelRect(context, 82, 98, 9, 5, "#e7b16d"); pixelRect(context, 89, 103, 12, 4, "#e7b16d");
    for (const [x, y] of [[18, 94], [42, 106], [126, 91], [143, 108], [34, 87]]) { pixelRect(context, x, y, 2, 5, "#506b72"); pixelRect(context, x - 1, y - 2, 4, 3, "#ffd88a"); }
    pixelRect(context, 17, 79, 2, 2, "#ffe3a1"); pixelRect(context, 47, 69, 2, 2, "#ffe3a1"); pixelRect(context, 147, 54, 2, 2, "#ffe3a1");
  } else if (scenery.id === "background-cherry") {
    pixelRect(context, 0, 78, 160, 42, "#76bb86"); pixelRect(context, 0, 87, 160, 33, "#5d9d7b"); pixelRect(context, 0, 107, 160, 13, "#43866f");
    pixelRect(context, 9, 64, 5, 26, "#74524d"); pixelRect(context, 2, 56, 24, 8, "#e995b8"); pixelRect(context, 0, 62, 28, 12, "#f2b3ce"); pixelRect(context, 5, 53, 15, 5, "#ffd3e2");
    pixelRect(context, 143, 64, 5, 26, "#74524d"); pixelRect(context, 133, 59, 25, 9, "#e995b8"); pixelRect(context, 130, 65, 29, 11, "#f2b3ce"); pixelRect(context, 136, 54, 15, 5, "#ffd3e2");
    pixelRect(context, 0, 95, 42, 7, "#64b9c2"); pixelRect(context, 0, 102, 48, 5, "#4c99a6"); pixelRect(context, 4, 96, 17, 2, "#d3fff2");
    const petal = Math.floor(time / 150) % 165;
    pixelRect(context, (petal + 21) % 160, 40 + (petal % 21), 3, 2, "#ffd4e3"); pixelRect(context, (petal + 81) % 160, 57 + (petal % 17), 2, 2, "#f7a7c5");
    for (const [x, y] of [[33, 91], [51, 111], [111, 96], [122, 112], [28, 108], [153, 94]]) { pixelRect(context, x, y, 2, 5, "#3d8b5e"); pixelRect(context, x - 1, y - 2, 4, 3, "#ffe4a6"); }
  } else if (scenery.id === "background-snow") {
    pixelRect(context, 0, 78, 160, 42, "#e9f7ff"); pixelRect(context, 0, 91, 160, 29, "#c9e6f3"); pixelRect(context, 0, 109, 160, 11, "#a8cfdf");
    pixelRect(context, 0, 72, 38, 18, "#b4d5e6"); pixelRect(context, 27, 61, 40, 29, "#c4e0ec"); pixelRect(context, 61, 73, 39, 17, "#b4d5e6"); pixelRect(context, 96, 63, 64, 28, "#c4e0ec");
    for (const [x, y, size] of [[13, 58, 13], [38, 67, 12], [126, 60, 16], [148, 70, 11]]) {
      pixelRect(context, x + size / 2 - 2, y + size, 4, 18, "#755a53");
      pixelRect(context, x + size / 2 - 6, y + size - 3, 12, 5, "#4e8b82"); pixelRect(context, x + size / 2 - 5, y + 5, 10, 6, "#67a69a");
      pixelRect(context, x + size / 2 - 3, y, 6, 7, "#f5ffff"); pixelRect(context, x, y + 11, size, 5, "#f5ffff");
    }
    pixelRect(context, 70, 100, 30, 5, "#8ec6d8"); pixelRect(context, 80, 96, 20, 4, "#bdeaf2"); pixelRect(context, 73, 101, 8, 2, "#fff");
    for (const [x, y] of [[24, 42], [55, 32], [102, 53], [146, 39], [81, 19], [9, 104], [151, 103]]) pixelRect(context, x, y, 2, 2, "#fff");
  } else if (scenery.id === "background-night") {
    pixelRect(context, 0, 65, 160, 55, "#31445d"); pixelRect(context, 0, 79, 160, 41, "#263b52");
    pixelRect(context, 0, 75, 29, 13, "#56617a"); pixelRect(context, 19, 62, 32, 26, "#626b83"); pixelRect(context, 43, 73, 31, 15, "#505b75");
    pixelRect(context, 72, 59, 31, 29, "#68718b"); pixelRect(context, 97, 71, 32, 17, "#56617a"); pixelRect(context, 126, 65, 34, 23, "#626b83");
    pixelRect(context, 0, 91, 160, 4, "#506f87"); pixelRect(context, 0, 97, 160, 23, "#203c53");
    for (const [x, y] of [[15, 100], [33, 110], [58, 98], [88, 112], [116, 101], [145, 109]]) { pixelRect(context, x, y, 8, 2, "#91c6ce"); pixelRect(context, x + 3, y - 2, 3, 2, "#bedfe0"); }
    for (const [x, y] of [[13, 92], [40, 103], [122, 94], [148, 99], [66, 91]]) pixelRect(context, x, y, 2, 3, "#ffe887");
  } else {
    // A dreamy crystal grove under the aurora, with floating islands instead of trees.
    pixelRect(context, 0, 73, 160, 47, "#554f86"); pixelRect(context, 0, 87, 160, 33, "#393e70"); pixelRect(context, 0, 109, 160, 11, "#2d355f");
    pixelRect(context, 0, 80, 45, 7, "#7869a0"); pixelRect(context, 21, 72, 37, 8, "#8475ad"); pixelRect(context, 112, 78, 48, 8, "#7869a0"); pixelRect(context, 123, 69, 29, 9, "#8a78b6");
    pixelRect(context, 14, 91, 9, 14, "#71d6dc"); pixelRect(context, 17, 86, 4, 5, "#b4f7ee"); pixelRect(context, 38, 101, 7, 12, "#c092f0"); pixelRect(context, 40, 96, 3, 5, "#e4c6ff");
    pixelRect(context, 124, 94, 9, 17, "#71d6dc"); pixelRect(context, 127, 88, 4, 6, "#c7fff1"); pixelRect(context, 144, 103, 7, 10, "#c092f0"); pixelRect(context, 146, 98, 3, 5, "#e4c6ff");
    pixelRect(context, 62, 100, 25, 2, "#9f8dc7"); pixelRect(context, 69, 96, 3, 4, "#e4c6ff"); pixelRect(context, 88, 104, 21, 2, "#9f8dc7");
    for (const [x, y] of [[31, 91], [53, 109], [105, 95], [113, 112], [95, 83], [5, 103], [153, 86]]) pixelRect(context, x, y, 2, 2, "#fff2ba");
  }
}

/** Gives the pet a scene-specific routine instead of repeating the same idle movement everywhere. */
function petWanderMotion(time) {
  const location = petVisualState?.location;
  const activity = petActivityLocation === location && time < petActivityUntil ? petActivity : "";
  const smoothstep = value => { const progress = Math.max(0, Math.min(1, value)); return progress * progress * (3 - 2 * progress); };
  const activityBlend = activity ? Math.min(
    smoothstep((time - petActivityStartedAt) / 380),
    smoothstep((petActivityUntil - time) / 620)
  ) : 0;
  if (location === "pond" && activity === "swim") {
    const idleX = Math.sin(time / 1800) * 3;
    const idleHop = Math.max(0, Math.sin(time / 1200)) * -3;
    const swimX = Math.sin((time - petActivityStartedAt) / 520) * 12;
    const swimHop = -8 + Math.sin(time / 390) * 1.5;
    return {
      x: idleX + (swimX - idleX) * activityBlend,
      walking: false,
      hop: idleHop + (swimHop - idleHop) * activityBlend,
      swimming: true,
      swimBlend: activityBlend
    };
  }
  if (location === "front-yard" && activity === "fetch") {
    const phase = Math.min(1, (time - petActivityStartedAt) / (petActivityUntil - petActivityStartedAt));
    const idleX = Math.sin(time / 1300) * 7;
    const fetchX = Math.sin(phase * Math.PI * 2) * 22;
    return { x: idleX + (fetchX - idleX) * activityBlend, walking: true, walkBlend: 1, hop: -Math.max(0, Math.sin(time / 360)) * 1.4 * activityBlend };
  }
  if (location === "home" && activity === "nap") return { x: 0, walking: false, hop: 0 };
  if (location === "home") return { x: Math.sin(time / 1450) * 12, walking: true, hop: 0 };
  if (location === "front-yard") return { x: Math.sin(time / 1300) * 7, walking: true, hop: 0 };
  if (location === "back-garden") return { x: Math.sin(time / 1700) * 5, walking: false, hop: -Math.max(0, Math.sin(time / 1500)) * 2 };
  if (location === "pond") return { x: Math.sin(time / 1800) * 3, walking: false, hop: Math.max(0, Math.sin(time / 1200)) * -3 };
  if (location === "orchard") return { x: Math.sin(time / 1200) * 6, walking: true, hop: 0 };
  const scene = petVisualState?.background || "background-meadow";
  if (scene === "background-sunset") {
    const phase = time % 16000;
    const reachingForFirefly = phase > 6200 && phase < 8200;
    return {
      x: Math.sin(time / 1500) * 3,
      walking: false,
      hop: reachingForFirefly ? -Math.sin((phase - 6200) / 2000 * Math.PI) * 7 : 0,
      reachingForFirefly
    };
  }
  if (scene === "background-cherry") {
    const phase = time % 12000;
    const catchingPetal = phase > 6500 && phase < 8300;
    return {
      x: Math.sin(time / 1800) * 7,
      walking: false,
      hop: catchingPetal ? -Math.sin((phase - 6500) / 1800 * Math.PI) * 5 : 0,
      catchingPetal
    };
  }
  if (scene === "background-night") return { x: 0, walking: false, hop: 0 };
  if (scene === "background-snow") {
    const phase = time % 16000;
    const snowHop = phase > 7800 && phase < 9600;
    return {
      x: Math.sin(time / 2200) * 5,
      walking: phase > 2500 && phase < 6200,
      hop: snowHop ? -Math.sin((phase - 7800) / 1800 * Math.PI) * 9 : 0,
      snowHop
    };
  }
  if (scene === "background-starlight") {
    return { x: Math.sin(time / 2100) * 6, walking: false, hop: -Math.sin(time / 920) * 3 };
  }

  const phase = time % 18000;
  const ease = progress => {
    const value = Math.max(0, Math.min(1, progress));
    return value * value * (3 - 2 * value);
  };
  if (phase < 2500) return { x: 0, walking: false, hop: 0 };
  if (phase < 5500) return { x: 16 * ease((phase - 2500) / 3000), walking: true, hop: 0 };
  if (phase < 7500) return { x: 16, walking: false, hop: 0 };
  if (phase < 11500) return { x: 16 - 30 * ease((phase - 7500) / 4000), walking: true, hop: 0 };
  if (phase < 14500) return { x: -14 + 14 * ease((phase - 11500) / 3000), walking: true, hop: 0 };
  return { x: 0, walking: false, hop: 0 };
}

/** Shows a gentle scene-specific speech bubble while the learner visits the pet page. */
function announcePetSceneMoment(time) {
  if (!user || currentPage !== "pet") {
    petSceneMomentKey = "";
    return;
  }
  const scene = petVisualState?.location || petVisualState?.background || "background-meadow";
  const cycle = Math.floor(time / 30000);
  const key = scene + ":" + cycle;
  if (key === petSceneMomentKey) return;
  petSceneMomentKey = key;
  const moments = {
    home: ["Home sweet home! I saved you a sunny spot 🏠", "I can hear the garden birds from my window 🐦"],
    "front-yard": ["I'm going to see what's in the mailbox! 📮", "The front yard is lovely today 🌼"],
    "back-garden": ["The flowers are growing so well! 🌷", "I think I spotted a tiny ladybug 🐞"],
    pond: ["The koi are making little ripples 🐟", "This pond is such a peaceful place 💧"],
    orchard: ["I wonder if the apples are ripe yet 🍎", "The orchard smells sweet today 🌳"],
    "background-meadow": ["A butterfly! I'm going to catch it! 🦋", "The meadow smells like flowers today 🌼"],
    "background-sunset": ["Look, a firefly is dancing near the trees! ✨", "I love this cozy sunset 🌇"],
    "background-cherry": ["A cherry blossom petal! I almost caught it 🌸", "Let's rest under the blossoms for a moment 🌸"],
    "background-snow": ["A snowflake tickled my nose! ❄️", "I'm making tiny pawprints in the snow 🐾"],
    "background-night": ["The stars are out. Maybe I should take a little nap... 🌙", "Shh... I'm dreaming about tomorrow's adventures 💤"],
    "background-starlight": ["I found a little sparkle among the stars! ✨", "This place feels like a dream 💫"]
  };
  const choices = moments[scene] || moments["background-meadow"];
  petReact(choices[cycle % choices.length]);
}

/** Draws small pixel effects that make each scenery feel like its own place. */
function drawPetSceneEvent(context, time) {
  const location = PET_LOCATIONS.find(item => item.id === petVisualState?.location);
  if (location) {
    const activity = petActivityLocation === location.id && time < petActivityUntil ? petActivity : "";
    if (activity === "swim") {
      const phase = Math.floor(time / 170) % 2;
      pixelRect(context, 53 + phase * 4, 96, 19, 2, "#e0ffff"); pixelRect(context, 89 - phase * 3, 102, 16, 2, "#8ce3ef");
      pixelRect(context, 107 + phase * 2, 86, 3, 4, "#d7ffff"); pixelRect(context, 108 + phase * 2, 83, 2, 3, "#d7ffff");
    } else if (activity === "fetch") {
      const progress = Math.min(1, (time - petActivityStartedAt) / (petActivityUntil - petActivityStartedAt));
      const ballX = 35 + (1 - Math.abs(progress * 2 - 1)) * 82;
      pixelRect(context, ballX - 4, 100, 8, 8, "#f4c64d"); pixelRect(context, ballX - 2, 98, 4, 2, "#f4c64d");
      pixelRect(context, ballX - 2, 103, 4, 2, "#fff3ce");
    } else if (activity === "nap") {
      const z = Math.floor(time / 460) % 2;
      pixelRect(context, 103, 44 - z * 3, 5, 2, "#8c86c8"); pixelRect(context, 107, 41 - z * 3, 3, 2, "#8c86c8");
    } else if (activity === "ladybugs") {
      const x = 105 + Math.floor((time - petActivityStartedAt) / 240) % 13;
      pixelRect(context, x, 86, 5, 5, "#e85855"); pixelRect(context, x + 2, 85, 2, 2, "#33423a");
      pixelRect(context, x + 1, 88, 1, 1, "#fff"); pixelRect(context, x + 4, 90, 1, 1, "#fff");
    } else if (activity === "pick-apple") {
      const drop = Math.min(1, (time - petActivityStartedAt) / 950);
      pixelRect(context, 111, 39 + drop * 39, 7, 7, "#d84d45"); pixelRect(context, 114, 37 + drop * 39, 2, 3, "#4c8d4d");
    }
    if (time < petLocationPropUntil && location.id === petLocationPropId) {
      const [x, y] = location.point;
      const sparkle = Math.floor(time / 120) % 2 ? "#fff3a3" : "#fff";
      pixelRect(context, x - 5, y - 2, 3, 3, sparkle); pixelRect(context, x + 5, y + 2, 3, 3, sparkle);
      pixelRect(context, x, y - 6, 2, 3, sparkle); pixelRect(context, x + 1, y + 7, 2, 3, sparkle);
    }
    return;
  }
  const scene = petVisualState?.background || "background-meadow";
  if (scene === "background-meadow") {
    const x = 111 + Math.sin(time / 630) * 16;
    const y = 47 + Math.sin(time / 390) * 5;
    pixelRect(context, x - 4, y, 4, 3, "#ffe89a"); pixelRect(context, x + 3, y - 2, 4, 4, "#f5a8bd");
    pixelRect(context, x, y, 2, 5, "#83514b"); pixelRect(context, x - 2, y + 4, 6, 2, "#fff8d8");
  } else if (scene === "background-sunset") {
    const phase = time % 4800;
    const x = 120 + Math.sin(time / 1100) * 14;
    const y = 67 + Math.cos(time / 790) * 8;
    if (phase < 3100) {
      const glow = Math.floor(time / 180) % 2 ? "#fff0a3" : "#ffc96e";
      pixelRect(context, x, y, 3, 3, glow); pixelRect(context, x - 3, y + 1, 2, 2, "#fff0a3");
      pixelRect(context, x + 4, y + 1, 2, 2, "#fff0a3"); pixelRect(context, x + 1, y - 3, 2, 2, "#fff0a3");
    }
  } else if (scene === "background-cherry") {
    if (petWanderMotion(time).catchingPetal) {
      pixelRect(context, 78, 39, 4, 2, "#ffd4e3"); pixelRect(context, 80, 37, 2, 2, "#fff0f6");
      pixelRect(context, 74, 43, 2, 2, "#f7a7c5"); pixelRect(context, 86, 41, 2, 2, "#f7a7c5");
    }
  } else if (scene === "background-snow") {
    const phase = time % 5200;
    const step = Math.floor(phase / 720);
    for (let i = 0; i < 4; i++) {
      const age = (step + i) % 4;
      const x = 47 + age * 11;
      const y = 106 - age * 2;
      pixelRect(context, x, y, 3, 2, "#83b8cc"); pixelRect(context, x + 4, y + 2, 3, 2, "#83b8cc");
    }
    const flakeX = 47 + Math.floor(phase / 38) % 67;
    const flakeY = 42 + Math.floor(phase / 90) % 29;
    pixelRect(context, flakeX, flakeY, 3, 3, "#fff"); pixelRect(context, flakeX - 2, flakeY + 1, 7, 1, "#e9f8ff");
  } else if (scene === "background-night") {
    const twinkle = Math.floor(time / 420) % 2 ? "#fff1a8" : "#cbdcff";
    pixelRect(context, 111, 37, 2, 7, twinkle); pixelRect(context, 108, 40, 8, 2, twinkle);
    if (time % 18000 > 15100 && time % 18000 < 17600) {
      pixelRect(context, 106, 32, 5, 2, "#d5d8ff"); pixelRect(context, 110, 29, 4, 2, "#d5d8ff");
    }
  } else if (scene === "background-starlight") {
    const sparkle = time % 700 < 350 ? "#fff3b5" : "#d8c7ff";
    for (const [x, y] of [[48, 51], [111, 59], [104, 84]]) {
      pixelRect(context, x, y + 2, 2, 5, sparkle); pixelRect(context, x - 2, y + 3, 6, 2, sparkle);
    }
  }
}

function drawPixelRedPanda(context, time, scale = 1, isFloating = false, interaction = null) {
  const reaction = interaction?.reaction || "";
  const visualState = interaction?.appearance || petVisualState;
  const appearance = visualState || { equippedCosmetics: {}, happiness: 70 };
  const floatingHovered = isFloating && (interaction?.hovered ?? petHovered);
  const jumpUntil = interaction?.jumpUntil ?? petFloatingJumpUntil;
  const jumping = isFloating && time < jumpUntil;
  const jumpProgress = jumping ? 1 - (jumpUntil - time) / 850 : 0;
  const hoverHop = floatingHovered ? Math.abs(Math.sin(time / 270)) * 10 : 0;
  const wandering = interaction?.standalone
    ? { x: 0, walking: false, hop: 0, walkBlend: 0 }
    : petWanderMotion(time);
  if (isFloating) {
    wandering.x *= .35;
    wandering.walking = false;
  } else {
    wandering.x = Math.max(-13, Math.min(13, wandering.x));
  }
  const walkStep = (wandering.walking || (!interaction?.standalone && petMapWalking)) ? -Math.abs(Math.sin(time / 150)) * 1.7 * (wandering.walkBlend ?? 1) : 0;
  const sceneHop = wandering.hop || 0;
  const activeActivity = !interaction?.standalone && petActivityLocation === visualState?.location && time < petActivityUntil ? petActivity : "";
  const swimBlend = !isFloating ? (wandering.swimBlend ?? (activeActivity === "swim" ? 1 : 0)) : 0;
  const swimming = swimBlend > .03;
  const careAction = !interaction?.standalone && time < petCareActionUntil ? petCareAction : "";
  const careElapsed = careAction ? 2600 - (petCareActionUntil - time) : 0;
  const careNod = careAction === "food" ? Math.abs(Math.sin(careElapsed / 165 * Math.PI)) * 2
    : careAction === "water" ? Math.abs(Math.sin(careElapsed / 340 * Math.PI)) * 2.5 : 0;
  const hop = swimming ? sceneHop : floatingHovered ? -hoverHop : jumping ? -Math.sin(Math.max(0, jumpProgress) * Math.PI) * 9
    : sceneHop + Math.sin(time / 450) * .8 + walkStep + careNod;
  const sleeping = !reaction && !floatingHovered && (activeActivity === "nap" || (visualState?.background === "background-night"
    && time % 18000 > 15100 && time % 18000 < 17600 && time > petHappyUntil));
  const happyMode = reaction ? reaction === "perfect" : (visualState?.happiness ?? 0) >= 60;
  const happy = reaction ? reaction === "perfect" : ((!interaction?.standalone && time < petHappyUntil) || happyMode);
  const blink = reaction === "perfect" || reaction === "low" ? false : time % 5100 > 4950;
  const equipped = appearance.equippedCosmetics || {};
  const itemFor = slot => PET_COSMETICS.find(item => item.id === equipped[slot]);
  const set = itemFor("set");
  const outfit = itemFor("body") || set;
  const neckwear = itemFor("neck");
  const pawwear = itemFor("paws");
  const pin = itemFor("pin");
  const backpack = itemFor("back");
  context.save();
  context.translate(80, 60);
  context.scale(scale, scale);
  context.translate(-80, -60);
  context.translate(wandering.x, hop);
  context.globalAlpha = 1 - swimBlend;
  pixelRect(context, 60, 108, 42, 4, "#469e61");
  context.globalAlpha = swimBlend;
  if (swimBlend > 0) {
    const ripple = Math.floor(time / 130) % 2 ? "#a7eff2" : "#e5ffff";
    pixelRect(context, 61, 104, 37, 2, ripple); pixelRect(context, 67, 109, 25, 2, "#65c8d9");
  }
  context.globalAlpha = 1;

  // Ringed red-panda tail, warm coat, and clear cream-white paws.
  if (backpack || set?.style === "astronaut") {
    pixelRect(context, 90, 78, 16, 20, "#643b35");
    pixelRect(context, 92, 80, 12, 15, backpack?.color || set?.color || "#d9f2ff");
    pixelRect(context, 92, 85, 12, 3, backpack?.accent || set?.accent || "#5cc9e8");
    pixelRect(context, 96, 82, 4, 3, "#fff");
  }
  pixelRect(context, 90, 79, 18, 20, "#65372e");
  pixelRect(context, 96, 75, 18, 20, "#ff8242");
  pixelRect(context, 105, 74, 19, 18, "#65372e");
  pixelRect(context, 112, 77, 16, 17, "#ff8242");
  pixelRect(context, 118, 82, 11, 14, "#65372e");
  pixelRect(context, 98, 77, 6, 17, "#fff0d2");
  pixelRect(context, 109, 76, 6, 16, "#fff0d2");
  pixelRect(context, 120, 83, 6, 12, "#fff0d2");
  pixelRect(context, 68, 75, 29, 28, "#65372e");
  pixelRect(context, 71, 76, 23, 24, "#ed603c");
  pixelRect(context, 76, 81, 13, 17, "#fff8e4");
  pixelRect(context, 65, 80, 7, 13, "#65372e");
  pixelRect(context, 67, 81, 5, 10, "#ff8242");
  if (outfit) {
    pixelRect(context, 70, 80, 27, 19, outfit.color || "#f4a261");
    pixelRect(context, 75, 81, 17, 3, outfit.accent || "#fff0d2");
    if (outfit.style === "apron") {
      pixelRect(context, 75, 83, 16, 15, outfit.color);
      pixelRect(context, 77, 88, 11, 5, outfit.accent);
    } else if (outfit.style === "graduation") {
      pixelRect(context, 70, 79, 28, 20, "#594b89"); pixelRect(context, 75, 81, 16, 4, "#f8dc78");
    } else if (outfit.style === "royal") {
      pixelRect(context, 69, 83, 29, 18, outfit.color); pixelRect(context, 73, 90, 20, 8, "#f4c5de");
    } else if (outfit.style === "gamer") {
      pixelRect(context, 70, 82, 27, 18, "#443889");
      pixelRect(context, 72, 84, 23, 2, "#53f4df"); pixelRect(context, 73, 92, 20, 2, "#f751d1");
    } else if (outfit.style === "astronaut") {
      pixelRect(context, 71, 81, 26, 18, "#edf8ff"); pixelRect(context, 74, 86, 20, 4, "#72d4ea"); pixelRect(context, 79, 92, 4, 4, "#f8dc78");
    } else {
      pixelRect(context, 79, 89, 3, 3, outfit.accent || "#fff0d2");
      pixelRect(context, 85, 89, 3, 3, outfit.accent || "#fff0d2");
    }
  }
  if (neckwear?.style === "bowtie") {
    pixelRect(context, 75, 80, 6, 5, neckwear.color); pixelRect(context, 84, 80, 6, 5, neckwear.color); pixelRect(context, 80, 81, 5, 4, neckwear.accent);
  } else if (neckwear?.style === "scarf") {
    pixelRect(context, 70, 79, 27, 5, neckwear.color); pixelRect(context, 88, 82, 6, 12, neckwear.color); pixelRect(context, 72, 80, 22, 2, neckwear.accent);
  } else if (neckwear?.style === "sailor") {
    pixelRect(context, 72, 80, 24, 4, neckwear.color); pixelRect(context, 74, 83, 7, 5, neckwear.accent); pixelRect(context, 87, 83, 7, 5, neckwear.accent); pixelRect(context, 80, 83, 6, 6, neckwear.color);
  }
  pixelRect(context, 72, 98, 8, 10, "#643b35");
  pixelRect(context, 85, 98, 8, 10, "#643b35");
  if (pawwear || outfit?.style === "socks") {
    const color = pawwear?.color || outfit.color;
    pixelRect(context, 72, 101, 8, 3, color); pixelRect(context, 85, 101, 8, 3, color);
  }
  pixelRect(context, 73, 103, 6, 5, "#fff");
  pixelRect(context, 86, 103, 6, 5, "#fff");
  pixelRect(context, 66, 88, 5, 5, "#fff");

  // Rounded ears and the red panda's signature dark eye mask and white cheeks.
  pixelRect(context, 64, 47, 15, 16, "#65372e"); pixelRect(context, 66, 44, 11, 20, "#65372e");
  pixelRect(context, 85, 44, 11, 20, "#65372e"); pixelRect(context, 83, 47, 15, 16, "#65372e");
  pixelRect(context, 68, 49, 8, 11, "#ff8242"); pixelRect(context, 87, 49, 8, 11, "#ff8242");
  pixelRect(context, 70, 50, 4, 7, "#fff8e4"); pixelRect(context, 89, 50, 4, 7, "#fff8e4");
  pixelRect(context, 62, 56, 39, 25, "#65372e");
  pixelRect(context, 66, 52, 31, 31, "#65372e");
  pixelRect(context, 65, 57, 34, 21, "#ed603c");
  pixelRect(context, 69, 54, 26, 27, "#ff8242");
  pixelRect(context, 67, 59, 13, 13, "#65372e"); pixelRect(context, 84, 59, 13, 13, "#65372e");
  pixelRect(context, 69, 57, 8, 3, "#fff8e4"); pixelRect(context, 87, 57, 8, 3, "#fff8e4");

  // Fluffy pale cheek patches and a little pixel smile.
  pixelRect(context, 65, 69, 16, 10, "#fff8e4");
  pixelRect(context, 83, 69, 16, 10, "#fff8e4");
  pixelRect(context, 75, 68, 15, 11, "#fff8e4");
  pixelRect(context, 61, 70, 5, 3, "#ff9bad");
  pixelRect(context, 63, 74, 5, 3, "#ff9bad");
  pixelRect(context, 99, 70, 5, 3, "#ff9bad");
  pixelRect(context, 97, 74, 5, 3, "#ff9bad");
  const closedLeft = sleeping || blink;
  const closedRight = sleeping || blink;
  if (closedLeft) pixelRect(context, 70, 65, 9, 2, "#653a38");
  else {
    if (reaction === "perfect") {
      pixelRect(context, 69, 58, 11, 15, "#fff0d2"); pixelRect(context, 70, 59, 9, 13, "#fff");
      pixelRect(context, 72, 61, 6, 10, "#563442"); pixelRect(context, 73, 62, 5, 8, "#291d31");
      pixelRect(context, 73, 61, 3, 3, "#fff"); pixelRect(context, 77, 68, 2, 2, "#fff");
    } else {
      pixelRect(context, 70, 60, 9, 11, "#fff0d2"); pixelRect(context, 71, 61, 7, 9, "#fff");
      pixelRect(context, 73, 62, 5, 8, "#563442"); pixelRect(context, 74, 63, 4, 6, "#291d31");
      pixelRect(context, 74, 62, 2, 2, "#fff"); pixelRect(context, 77, 68, 2, 2, "#fff");
    }
  }
  if (closedRight) pixelRect(context, 86, 65, 9, 2, "#653a38");
  else {
    if (reaction === "perfect") {
      pixelRect(context, 85, 58, 11, 15, "#fff0d2"); pixelRect(context, 86, 59, 9, 13, "#fff");
      pixelRect(context, 88, 61, 6, 10, "#563442"); pixelRect(context, 89, 62, 5, 8, "#291d31");
      pixelRect(context, 89, 61, 3, 3, "#fff"); pixelRect(context, 93, 68, 2, 2, "#fff");
    } else {
      pixelRect(context, 86, 60, 9, 11, "#fff0d2"); pixelRect(context, 87, 61, 7, 9, "#fff");
      pixelRect(context, 89, 62, 5, 8, "#563442"); pixelRect(context, 90, 63, 4, 6, "#291d31");
      pixelRect(context, 90, 62, 2, 2, "#fff"); pixelRect(context, 93, 68, 2, 2, "#fff");
    }
  }
  pixelRect(context, 80, 69, 4, 3, "#643b35");
  pixelRect(context, 81, 72, 2, 3, "#643b35");
  pixelRect(context, 78, 74, 4, 2, "#643b35");
  pixelRect(context, 82, 74, 4, 2, "#643b35");
  if (itemFor("face")?.style === "glasses") {
    const frame = itemFor("face").color;
    pixelRect(context, 68, 60, 10, 2, frame); pixelRect(context, 68, 66, 10, 2, frame);
    pixelRect(context, 68, 61, 2, 5, frame); pixelRect(context, 76, 61, 2, 5, frame);
    pixelRect(context, 86, 60, 10, 2, frame); pixelRect(context, 86, 66, 10, 2, frame);
    pixelRect(context, 86, 61, 2, 5, frame); pixelRect(context, 94, 61, 2, 5, frame);
    pixelRect(context, 78, 62, 8, 2, frame);
  }
  if (pin?.style === "flower") {
    pixelRect(context, 95, 84, 4, 4, pin.accent); pixelRect(context, 99, 88, 4, 4, pin.accent);
    pixelRect(context, 95, 92, 4, 4, pin.accent); pixelRect(context, 91, 88, 4, 4, pin.accent);
    pixelRect(context, 96, 88, 4, 4, pin.color);
  }
  if (sleeping) {
    pixelRect(context, 102, 48, 8, 2, "#665a9a"); pixelRect(context, 108, 50, 2, 3, "#665a9a");
    pixelRect(context, 104, 53, 2, 2, "#665a9a"); pixelRect(context, 102, 55, 8, 2, "#665a9a");
  }
  if (happy) {
    pixelRect(context, 59, 54, 4, 4, "#ff8e9f"); pixelRect(context, 55, 58, 4, 4, "#ff8e9f");
    pixelRect(context, 99, 53, 4, 4, "#ff8e9f"); pixelRect(context, 103, 57, 4, 4, "#ff8e9f");
  }
  const headwear = itemFor("head");
  const headStyle = set?.style || headwear?.style;
  const headColor = set?.color || headwear?.color || "#ff9db6";
  const headAccent = set?.accent || headwear?.accent || "#fff0d2";
  if (headStyle === "leaf") {
    pixelRect(context, 75, 45, 5, 8, headColor); pixelRect(context, 79, 41, 5, 9, headAccent);
    pixelRect(context, 84, 45, 5, 8, headColor); pixelRect(context, 79, 48, 5, 3, "#3f8f50");
  } else if (headStyle === "headband") {
    pixelRect(context, 68, 49, 28, 4, headColor); pixelRect(context, 76, 46, 7, 5, headAccent);
    pixelRect(context, 79, 44, 3, 8, headColor);
  } else if (headStyle === "pencil") {
    pixelRect(context, 88, 48, 15, 3, headColor); pixelRect(context, 99, 46, 4, 4, headAccent); pixelRect(context, 87, 48, 3, 3, "#ed6861");
  } else if (headStyle === "wizard") {
    pixelRect(context, 70, 47, 25, 4, "#403b78"); pixelRect(context, 75, 43, 17, 4, headColor); pixelRect(context, 78, 39, 12, 4, headColor); pixelRect(context, 82, 34, 5, 5, headColor); pixelRect(context, 85, 39, 3, 3, headAccent); pixelRect(context, 76, 46, 3, 3, headAccent);
  } else if (headStyle === "headphones") {
    pixelRect(context, 68, 49, 5, 12, "#34334b"); pixelRect(context, 91, 49, 5, 12, "#34334b");
    pixelRect(context, 70, 46, 24, 4, headColor); pixelRect(context, 67, 54, 7, 10, headColor); pixelRect(context, 90, 54, 7, 10, headColor);
    pixelRect(context, 69, 57, 3, 4, headAccent); pixelRect(context, 92, 57, 3, 4, headAccent);
  } else if (headStyle === "beret") {
    pixelRect(context, 68, 46, 26, 5, "#643b35"); pixelRect(context, 71, 42, 22, 7, headColor); pixelRect(context, 75, 39, 15, 5, headColor); pixelRect(context, 73, 48, 17, 2, headAccent);
  } else if (headStyle === "graduation") {
    pixelRect(context, 68, 44, 30, 4, "#342b56"); pixelRect(context, 72, 40, 22, 4, "#4e427d");
    pixelRect(context, 79, 38, 5, 3, headAccent); pixelRect(context, 95, 43, 2, 10, headAccent); pixelRect(context, 93, 51, 5, 2, headAccent);
  } else if (headStyle === "astronaut") {
    pixelRect(context, 64, 51, 4, 17, headAccent); pixelRect(context, 96, 51, 4, 17, headAccent);
    pixelRect(context, 67, 47, 28, 4, headAccent); pixelRect(context, 67, 68, 28, 4, headAccent);
    pixelRect(context, 70, 49, 22, 2, "#fff"); pixelRect(context, 65, 56, 3, 7, headColor); pixelRect(context, 96, 56, 3, 7, headColor);
  } else if (headStyle === "royal") {
    pixelRect(context, 70, 43, 24, 8, headColor); pixelRect(context, 72, 38, 4, 6, headAccent); pixelRect(context, 80, 35, 5, 9, headAccent); pixelRect(context, 89, 38, 4, 6, headAccent); pixelRect(context, 73, 47, 18, 2, "#e49b32");
  } else if (headStyle === "gamer") {
    pixelRect(context, 68, 49, 5, 12, "#342d5d"); pixelRect(context, 91, 49, 5, 12, "#342d5d");
    pixelRect(context, 70, 46, 24, 4, headColor); pixelRect(context, 67, 54, 7, 10, headColor); pixelRect(context, 90, 54, 7, 10, headColor);
    pixelRect(context, 69, 57, 3, 4, "#58f2df"); pixelRect(context, 92, 57, 3, 4, "#fa60dc");
  }
  if (happyMode) {
    const shimmer = time % 900 < 690;
    if (shimmer) {
      for (const [x, y] of [[53, 60], [104, 54], [107, 78], [57, 84]]) {
        pixelRect(context, x, y + 2, 2, 4, "#fff1a1"); pixelRect(context, x - 1, y + 3, 4, 2, "#ffc94d");
      }
      pixelRect(context, 109, 69, 5, 5, "#ffcf4a"); pixelRect(context, 110, 70, 2, 2, "#fff8cc");
    }
  } else {
    pixelRect(context, 104, 39, 22, 16, "#643b35"); pixelRect(context, 106, 41, 18, 12, "#fff");
    pixelRect(context, 112, 43, 5, 7, "#6ccaf0"); pixelRect(context, 113, 42, 3, 2, "#6ccaf0");
    pixelRect(context, 116, 46, 2, 2, "#d0f6ff");
  }
  if (careAction) {
    // A little bowl and reaching paw make feeding and watering visible in the pixel scene.
    pixelRect(context, 97, 88, 10, 4, "#ed603c");
    pixelRect(context, 103, 90, 5, 4, "#fff8e4");
    pixelRect(context, 106, 99, 17, 5, careAction === "food" ? "#b65f42" : "#6d9db9");
    pixelRect(context, 108, 98, 13, 3, careAction === "food" ? "#ed9671" : "#d9f5ff");
    if (careAction === "food") {
      pixelRect(context, 112, 95, 6, 4, "#f3b94f"); pixelRect(context, 114, 94, 2, 2, "#69a85e");
      if (Math.floor(careElapsed / 220) % 2 === 0) {
        pixelRect(context, 101, 79, 2, 2, "#f3b94f"); pixelRect(context, 106, 83, 2, 2, "#f3b94f");
      }
    } else {
      pixelRect(context, 111, 98, 8, 2, "#72cbe8");
      const dropletY = 81 + Math.floor(careElapsed / 180) % 4;
      pixelRect(context, 101, dropletY, 3, 4, "#79d8f0"); pixelRect(context, 102, dropletY - 2, 2, 3, "#b5efff");
    }
  }
  if (reaction === "perfect") {
    // Lift both cream-tipped paws for a little celebratory cheer.
    pixelRect(context, 62, 81, 8, 11, "#65372e"); pixelRect(context, 64, 82, 5, 9, outfit?.color || "#ed603c");
    pixelRect(context, 59, 75, 10, 9, "#65372e"); pixelRect(context, 61, 76, 7, 7, "#fff8e4");
    pixelRect(context, 91, 81, 8, 11, "#65372e"); pixelRect(context, 93, 82, 5, 9, outfit?.color || "#ed603c");
    pixelRect(context, 93, 75, 10, 9, "#65372e"); pixelRect(context, 94, 76, 7, 7, "#fff8e4");
  } else if (reaction === "low") {
    // Tiny blue tears and a drooping mouth give the panda a playful pout.
    pixelRect(context, 68, 70, 3, 6, "#62c4e4"); pixelRect(context, 69, 75, 3, 3, "#d9f6ff");
    pixelRect(context, 94, 70, 3, 6, "#62c4e4"); pixelRect(context, 93, 75, 3, 3, "#d9f6ff");
    pixelRect(context, 78, 77, 3, 2, "#643b35"); pixelRect(context, 81, 79, 4, 2, "#643b35");
    pixelRect(context, 85, 77, 3, 2, "#643b35");
  }
  context.restore();
}

function drawPetCanvas(canvas, timestamp, withLandscape) {
  if (!canvas) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (withLandscape) {
    context.save();
    context.scale(canvas.width / 160, canvas.height / 120);
    if (petVisualState?.location) drawPetHomeScene(context, timestamp, petVisualState.location);
    else drawPixelLandscape(context, timestamp, petVisualState?.background);
    context.restore();
    return;
  }
  if (canvas === quizPetReactionCanvas) {
    drawPixelRedPanda(context, timestamp, 1.24, true, {
      hovered: false,
      jumpUntil: 0,
      standalone: true,
      reaction: quizPetReactionMood,
      appearance: petVisualState || readPetState()
    });
    return;
  }
  if (canvas === loginPanda) {
    const frameTime = authReducedMotion?.matches ? 0 : timestamp;
    drawPixelRedPanda(context, frameTime, 1.24, true, {
      hovered: loginPandaHovered && !authReducedMotion?.matches,
      jumpUntil: authReducedMotion?.matches ? 0 : loginPandaJumpUntil,
      standalone: true,
      appearance: { happiness: 80, equippedCosmetics: {} }
    });
    return;
  }
  drawPixelRedPanda(context, timestamp, 1, canvas === petFloatingCanvas);
  if (canvas === petSceneCanvas) drawPetSceneEvent(context, timestamp);
}

function animatePetScenes(timestamp) {
  if (!document.hidden) {
    if (user) {
      drawPetCanvas(petBackgroundCanvas, timestamp, true);
      drawPetCanvas(petSceneCanvas, timestamp, false);
      drawPetCanvas(petFloatingCanvas, timestamp, false);
      if (quizPetReactionCard && !quizPetReactionCard.hidden) drawPetCanvas(quizPetReactionCanvas, timestamp, false);
      drawPetHomeMapArt(timestamp);
      announcePetSceneMoment(timestamp);
    } else {
      drawPetCanvas(loginPanda, timestamp, false);
    }
  }
  window.requestAnimationFrame(animatePetScenes);
}
window.requestAnimationFrame(animatePetScenes);

function petPointerMove(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = (event.clientX - rect.left) / rect.width * 160;
  const y = (event.clientY - rect.top) / rect.height * 120;
  const roamOffset = petWanderMotion(performance.now()).x;
  const petX = x - roamOffset * (canvas === petFloatingCanvas ? .35 : 1);
  const scale = 1;
  const overPanda = petX >= 80 - 25 * scale && petX <= 80 + 48 * scale
    && y >= 60 - 35 * scale && y <= 60 + 50 * scale;
  if (canvas === petFloatingCanvas) {
    if (overPanda && !petHovered) petFloatingJumpUntil = performance.now() + 850;
    petHovered = overPanda;
  }
  return overPanda;
}
function petPointerLeave(canvas) { if (canvas === petFloatingCanvas) petHovered = false; }
function petCanvasKeydown(event) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  petTalk("page");
}

for (const canvas of [petSceneCanvas, petFloatingCanvas]) {
  canvas.addEventListener("pointermove", event => petPointerMove(event, canvas));
  canvas.addEventListener("pointerleave", () => petPointerLeave(canvas));
}
petSceneCanvas.addEventListener("click", event => {
  if (performance.now() < petSwipeSuppressClickUntil) return;
  if (petPointerMove(event, petSceneCanvas)) petTalk("page");
});
petSceneCanvas.addEventListener("keydown", petCanvasKeydown);
byId("pet-floating-button").addEventListener("click", () => petTalk("floating"));

function usePetSupply(supply) {
  const pet = readPetState();
  if (supply === "food") {
    if (pet.food < 1) return;
    pet.food--;
    pet.happiness = Math.min(100, pet.happiness + 20);
  } else {
    if (pet.water < 1) return;
    pet.water--;
    pet.happiness = Math.min(100, pet.happiness + 12);
  }
  petCareAction = supply;
  petCareActionUntil = performance.now() + 2600;
  savePetState(pet);
  renderPet();
  petReact(supply === "food" ? "Yum! Thanks for the snack! 😊" : "Ahh, so refreshing! 💧😊");
}

byId("pet-name-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = byId("pet-name-input");
  const name = input.value.trim().slice(0, 24);
  if (!name) { input.focus(); return; }
  const pet = readPetState();
  pet.name = name;
  const saved = savePetState(pet);
  const nameStatus = byId("pet-name-save-status");
  nameStatus.hidden = false;
  nameStatus.textContent = saved
    ? "Saved as “" + name + "” for this account in this browser."
    : "The browser could not save this name. Check that site storage is enabled.";
  nameStatus.classList.toggle("is-error", !saved);
  if (!saved) return;
  renderPet();
  petReact("Nice to meet you properly! I'm " + name + "! 🐾");
});
byId("pet-name-input").addEventListener("input", () => { byId("pet-name-save-status").hidden = true; });
byId("feed-pet").addEventListener("click", () => usePetSupply("food"));
byId("water-pet").addEventListener("click", () => usePetSupply("water"));

function selectTaskTab(name) {
  for (const button of document.querySelectorAll("[data-task-tab]")) {
    const selected = button.dataset.taskTab === name;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  for (const panel of document.querySelectorAll(".task-panel")) panel.hidden = panel.id !== "task-panel-" + name;
  if (name === "online") renderOnlineTime();
}

for (const button of document.querySelectorAll("[data-task-tab]")) {
  button.addEventListener("click", () => selectTaskTab(button.dataset.taskTab));
  button.addEventListener("keydown", event => {
    const tabs = [...document.querySelectorAll("[data-task-tab]")];
    const index = tabs.indexOf(button);
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
      : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    tabs[next].focus();
    selectTaskTab(tabs[next].dataset.taskTab);
  });
}
selectTaskTab("daily");

function renderWeeklyXpChart() {
  const host = byId("weekly-xp-chart");
  if (!host || !user) return;
  const days = currentWeekDates();
  const xpByDay = readXpByDay();
  const values = days.map(date => Math.max(0, Number(xpByDay[date]) || 0));
  const maxValue = Math.max(10, ...values);
  const maxScale = Math.ceil(maxValue / 10) * 10;
  const top = 42;
  const bottom = 184;
  const left = 58;
  const right = 672;
  const step = (right - left) / 6;
  const xPoints = values.map((_, index) => left + step * index);
  const yPoints = values.map(value => bottom - (value / maxScale) * (bottom - top));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 700 230");
  svg.setAttribute("class", "weekly-xp-svg");
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", "Weekly XP earned. XP is vertical; Monday through Sunday is horizontal.");
  const makeSvg = (tag, attrs, text) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  for (let index = 0; index < 4; index++) {
    const y = top + (bottom - top) * index / 3;
    const value = Math.round(maxScale * (3 - index) / 3);
    svg.append(makeSvg("line", { x1: left, y1: y, x2: right, y2: y, class: "weekly-xp-gridline" }));
    svg.append(makeSvg("text", { x: left - 10, y: y + 4, "text-anchor": "end", class: "weekly-xp-axis-label" }, String(value)));
  }
  svg.append(makeSvg("title", {}, "XP earned each day this week"));
  const points = xPoints.map((x, index) => x + "," + yPoints[index]).join(" ");
  svg.append(makeSvg("polyline", { points, class: "weekly-xp-line" }));
  const letters = ["M", "T", "W", "T", "F", "S", "S"];
  const tooltip = byId("weekly-xp-tooltip");
  tooltip.hidden = true;
  values.forEach((value, index) => {
    const date = new Date(days[index] + "T12:00:00");
    const label = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(date);
    const circle = makeSvg("circle", { cx: xPoints[index], cy: yPoints[index], r: 5.5, class: "weekly-xp-point", tabindex: "0", role: "img", "aria-label": label + ": " + value + " XP earned" });
    const showTooltip = () => {
      tooltip.textContent = label + " · " + value + " XP";
      const width = host.clientWidth;
      const height = host.clientHeight;
      tooltip.style.left = Math.max(62, Math.min(width - 62, xPoints[index] / 700 * width)) + "px";
      tooltip.style.top = Math.max(30, yPoints[index] / 230 * height) + "px";
      tooltip.hidden = false;
    };
    circle.addEventListener("pointerenter", showTooltip);
    circle.addEventListener("pointerleave", () => { tooltip.hidden = true; });
    circle.addEventListener("focus", showTooltip);
    circle.addEventListener("blur", () => { tooltip.hidden = true; });
    svg.append(circle, makeSvg("text", { x: xPoints[index], y: 218, "text-anchor": "middle", class: "weekly-xp-day" }, letters[index]));
  });
  host.replaceChildren(svg);
}

function recordStudyDay() {
  if (!user) return;
  const key = "study-tutor-study-days:" + user.id;
  const days = localProfileList(key);
  const today = localDateKey(new Date());
  if (days.includes(today)) return;
  days.push(today);
  saveProfileList(key, days);
  const run = consecutiveStudyDaysEndingToday(days);
  if (run === 3 || run === 7) {
    const pet = readPetState();
    pet.coins += 2;
    savePetState(pet);
    toast(run + "-day study streak! +2 bonus coins 🔥");
    renderPet();
  }
  renderStudyStreak();
  renderWeeklyTasks();
}

function consecutiveStudyDaysEndingToday(days) {
  const dates = new Set(days);
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  let run = 0;
  while (dates.has(localDateKey(date))) {
    run++;
    date.setDate(date.getDate() - 1);
  }
  return run;
}

function renderStudyStreak() {
  const count = studyStreak();
  byId("streak-days").textContent = new Set(localProfileList("study-tutor-study-days:" + user.id)).size;
  const messages = [
    "Your next small step starts a bright rhythm.",
    "You’re building a bright rhythm!",
    "Keep your momentum glowing!",
    "Your steady effort is adding up.",
    "You’re making real progress.",
    "Keep showing up for yourself!",
    "You’re building a strong habit.",
    "Your dedication is shining through!"
  ];
  byId("metric-streak").textContent = messages[Math.min(count, 7)];
  const completed = new Set(localProfileList("study-tutor-study-days:" + user.id));
  const today = localDateKey(new Date());
  const host = byId("streak-week");
  host.replaceChildren();
  const initials = ["M", "T", "W", "T", "F", "S", "S"];
  currentWeekDates().forEach((date, index) => {
    const day = new Date(date + "T12:00:00");
    const active = completed.has(date);
    const cell = element("div", "", "streak-day" + (active ? " is-active" : "") + (date === today ? " is-today" : ""));
    cell.setAttribute("aria-label", new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(day)
      + (active ? ": study streak active" : ": no study check-in"));
    cell.append(element("span", initials[index], "streak-day-name"));
    host.append(cell);
  });
  renderStreakCalendar();
}

let streakCalendarMonth = new Date();
streakCalendarMonth.setDate(1);

function renderStreakCalendar() {
  if (!user || !byId("streak-calendar-grid")) return;
  const month = new Date(streakCalendarMonth.getFullYear(), streakCalendarMonth.getMonth(), 1);
  const completed = new Set(localProfileList("study-tutor-study-days:" + user.id));
  const host = byId("streak-calendar-grid");
  const total = completed.size;
  byId("streak-calendar-total").textContent = total + (total === 1 ? " study day logged" : " study days logged");
  byId("streak-calendar-month").textContent = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month);
  host.replaceChildren();
  const offset = (month.getDay() + 6) % 7;
  for (let blank = 0; blank < offset; blank++) {
    const spacer = element("span", "", "streak-calendar-empty");
    spacer.setAttribute("role", "presentation");
    host.append(spacer);
  }
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = localDateKey(new Date());
  for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber++) {
    const date = new Date(month.getFullYear(), month.getMonth(), dayNumber);
    const key = localDateKey(date);
    const active = completed.has(key);
    const cell = element("div", "", "streak-calendar-day" + (active ? " is-active" : "") + (key === today ? " is-today" : ""));
    cell.setAttribute("role", "gridcell");
    cell.setAttribute("aria-label", new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(date)
      + (active ? ": study day" : ": no study activity"));
    cell.append(element("span", String(dayNumber), "streak-calendar-day-number"));
    if (active) cell.append(element("span", "✦", "streak-calendar-sparkle"));
    host.append(cell);
  }
  const current = new Date();
  current.setDate(1);
  byId("streak-calendar-next").disabled = month.getFullYear() > current.getFullYear()
    || (month.getFullYear() === current.getFullYear() && month.getMonth() >= current.getMonth());
}

function shiftStreakCalendarMonth(amount) {
  streakCalendarMonth = new Date(streakCalendarMonth.getFullYear(), streakCalendarMonth.getMonth() + amount, 1);
  const current = new Date();
  current.setDate(1);
  if (streakCalendarMonth.getFullYear() > current.getFullYear()
      || (streakCalendarMonth.getFullYear() === current.getFullYear() && streakCalendarMonth.getMonth() > current.getMonth())) {
    streakCalendarMonth = current;
  }
  renderStreakCalendar();
}

byId("streak-calendar-open").addEventListener("click", () => {
  streakCalendarMonth = new Date();
  streakCalendarMonth.setDate(1);
  renderStreakCalendar();
  byId("streak-calendar-dialog").showModal();
});
byId("streak-calendar-close").addEventListener("click", () => byId("streak-calendar-dialog").close());
byId("streak-calendar-previous").addEventListener("click", () => shiftStreakCalendarMonth(-1));
byId("streak-calendar-next").addEventListener("click", () => shiftStreakCalendarMonth(1));
byId("streak-calendar-dialog").addEventListener("click", event => {
  if (event.target === byId("streak-calendar-dialog")) byId("streak-calendar-dialog").close();
});

function achievementDefinitions(data, extras) {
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
    { group: "activity", title: "First quiz", detail: "Complete your first quiz", current: data.attemptCount, target: 1, earned: data.attemptCount >= 1, points: 10, icon: "✦" },
    { group: "results", title: "Perfect score", detail: "Earn full marks on a quiz", current: data.perfectCount, target: 1, earned: data.perfectCount >= 1, points: 20, icon: "★" },
    { group: "topics", title: "Topic explorer", detail: "Practice three different topics", current: data.topics.length, target: 3, earned: data.topics.length >= 3, points: 15, icon: "⌖" },
    { group: "activity", title: "Practice regular", detail: "Complete five quizzes", current: data.attemptCount, target: 5, earned: data.attemptCount >= 5, points: 15, icon: "◷" },
    { group: "activity", title: "Dedicated learner", detail: "Complete ten quizzes", current: data.attemptCount, target: 10, earned: data.attemptCount >= 10, points: 25, icon: "◆" },
    { group: "topics", title: "Topic collector", detail: "Practice five different topics", current: data.topics.length, target: 5, earned: data.topics.length >= 5, points: 20, icon: "▦" },
    { group: "results", title: "Perfectionist", detail: "Earn five perfect scores", current: data.perfectCount, target: 5, earned: data.perfectCount >= 5, points: 30, icon: "✧" },
    { group: "results", title: "Accuracy ace", detail: "Reach 80% accuracy after answering ten questions", current: data.answeredCount, target: 10, earned: data.answeredCount >= 10 && data.accuracy >= 80, points: 25, icon: "✓" },
    { group: "growth", title: "Comeback learner", detail: "Improve a topic score by 20 percentage points", current: Number(comeback), target: 1, earned: comeback, points: 20, icon: "↗" },
    { group: "growth", title: "Mistake fixer", detail: "Correct three questions you previously missed", current: fixed.size, target: 3, earned: fixed.size >= 3, points: 20, icon: "↻" },
    { group: "library", title: "Library builder", detail: "Save three learning materials", current: extras.materials, target: 3, earned: extras.materials >= 3, points: 10, icon: "▤" },
    { group: "planning", title: "Exam planner", detail: "Add an exam to your calendar", current: extras.exams, target: 1, earned: extras.exams >= 1, points: 10, icon: "▣" },
    { group: "planning", title: "Steady planner", detail: "Plan five calendar events", current: extras.plannedEvents, target: 5, earned: extras.plannedEvents >= 5, points: 20, icon: "◷" },
    { group: "tools", title: "Tutor curious", detail: "Ask the AI tutor three questions", current: extras.tutorTurns, target: 3, earned: extras.tutorTurns >= 3, points: 15, icon: "✧" },
    { group: "tools", title: "Favorite collector", detail: "Save five favorite questions", current: extras.favorites, target: 5, earned: extras.favorites >= 5, points: 15, icon: "☆" }
  ];
}

function renderAchievementRewards(data) {
  const definitions = achievementDefinitions(data, achievementContext());
  const earnedKey = "study-tutor-earned-achievements:" + user.id;
  const previousEarned = new Set(localProfileList(earnedKey));
  let hasPreviousEarned;
  try { hasPreviousEarned = localStorage.getItem(earnedKey) !== null; } catch { hasPreviousEarned = false; }
  const currentEarned = definitions.filter(item => item.earned).map(item => item.title);
  const newlyEarned = achievementsReady && hasPreviousEarned
    ? currentEarned.filter(title => !previousEarned.has(title)) : [];
  initializeXpFromAchievements(definitions, hasPreviousEarned ? previousEarned : new Set(currentEarned));
  if (achievementsReady) saveProfileList(earnedKey, currentEarned);
  const achievementXp = definitions.filter(item => newlyEarned.includes(item.title))
    .reduce((total, item) => total + item.points, 0);
  if (achievementXp) addXp(achievementXp, false);
  const host = byId("achievements");
  host.replaceChildren();
  const categories = [
    { id: "activity", title: "Quiz activity" },
    { id: "results", title: "Scores & accuracy" },
    { id: "topics", title: "Topic exploration" },
    { id: "growth", title: "Growth & review" },
    { id: "library", title: "Learning library" },
    { id: "planning", title: "Study planning" },
    { id: "tools", title: "Study tools" }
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
      if (newlyEarned.includes(item.title)) badge.classList.add("is-newly-earned");
      const meter = element("div", "", "achievement-progress");
      const progressBar = element("progress");
      progressBar.max = item.target;
      progressBar.value = Math.min(item.current, item.target);
      progressBar.setAttribute("aria-label", item.title + " progress");
      meter.append(progressBar, element("span", Math.min(item.current, item.target) + "/" + item.target, "muted small"));
      badge.append(element("span", item.icon, "achievement-icon"), element("strong", item.title),
        element("p", item.earned ? "Earned · +" + item.points + " XP" : item.detail, "muted"), meter);
      cards.append(badge);
    }
    section.append(heading, cards);
    host.append(section);
  }
  for (const title of newlyEarned) {
    toast("Achievement unlocked: " + title + "!", "ok");
  }
}

function renderProfileRewards() {
  if (!user) return;
  const points = totalXp();
  const level = Math.floor(points / 500) + 1;
  const levelProgress = points % 500;
  const progressPercent = Math.floor(levelProgress / 5);
  const ranks = [
    { level: 1, id: "study-sprout", title: "Study Sprout" },
    { level: 3, id: "baby-boss", title: "Baby Boss" },
    { level: 5, id: "note-ninja", title: "Note Ninja" },
    { level: 10, id: "quiz-master", title: "Quiz Master" },
    { level: 20, id: "exam-legend", title: "Exam Legend" }
  ];
  const earnedRanks = ranks.filter(rank => level >= rank.level);
  const currentRank = earnedRanks[earnedRanks.length - 1] || ranks[0];
  const nextRank = ranks.find(rank => rank.level > level);
  byId("profile-level-badge").textContent = "Lv. " + level;
  byId("profile-level-rank").textContent = currentRank.title;
  byId("profile-level-xp").textContent = levelProgress + " / 500 XP · " + progressPercent + "%";
  byId("profile-level-progress").value = levelProgress;
  byId("profile-level-progress").setAttribute("aria-valuetext", levelProgress + " of 500 XP, " + progressPercent + " percent");
  byId("profile-next-rank").textContent = nextRank
    ? nextRank.title + " unlocks at Level " + nextRank.level + " · " + Math.max(0, (nextRank.level - 1) * 500 - points) + " XP to go."
    : "You’ve reached the highest study rank. Keep earning XP to fill your next level.";

  const rewardThemes = [
    { id: "default", label: "Midnight glow", points: 0 },
    { id: "ocean", label: "Ocean lights", points: 40 },
    { id: "violet", label: "Violet dream", points: 90 },
    { id: "coral", label: "Coral dusk", points: 140 },
    { id: "forest", label: "Forest canopy", points: 180 }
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
  byId("profile-card").dataset.banner = select.value;

  const avatarFrames = [
    { id: "default", label: "Classic", level: 1 },
    { id: "zzz", label: "Sleepy Zzz", level: 2 },
    { id: "santa", label: "Snow Day", level: 3 },
    { id: "halo", label: "Halo Bloom", level: 5 },
    { id: "aurora", label: "Aurora Spark", level: 10 },
    { id: "star", label: "Exam Star", level: 20 }
  ];
  const frameSelect = byId("avatar-frame");
  const savedFrame = (() => { try { return localStorage.getItem("study-tutor-avatar-frame:" + user.id) || "default"; } catch { return "default"; } })();
  frameSelect.replaceChildren();
  for (const frame of avatarFrames) {
    const option = element("option", frame.label + (frame.level > 1 ? " · Lv. " + frame.level : ""));
    option.value = frame.id;
    option.disabled = level < frame.level;
    frameSelect.append(option);
  }
  const activeFrame = avatarFrames.find(item => item.id === savedFrame && level >= item.level)?.id || "default";
  frameSelect.value = activeFrame;
  for (const avatar of [byId("avatar"), byId("profile-avatar-preview"), byId("profile-avatar-popover-image")]) avatar.dataset.frame = activeFrame;

  const titleSelect = byId("profile-title-select");
  const savedTitle = (() => { try { return localStorage.getItem("scoreup-profile-title:" + user.id) || ""; } catch { return ""; } })();
  titleSelect.replaceChildren();
  for (const rank of ranks) {
    const option = element("option", rank.title + " · Lv. " + rank.level);
    option.value = rank.id;
    option.disabled = level < rank.level;
    titleSelect.append(option);
  }
  const activeTitle = ranks.find(rank => rank.id === savedTitle && level >= rank.level)?.id || currentRank.id;
  titleSelect.value = activeTitle;
}

const profileStyleDialog = byId("profile-style-dialog");
byId("open-profile-style").addEventListener("click", () => profileStyleDialog.showModal());
byId("close-profile-style").addEventListener("click", () => profileStyleDialog.close());
profileStyleDialog.addEventListener("click", event => {
  if (event.target === profileStyleDialog) profileStyleDialog.close();
});
byId("save-profile-style").addEventListener("click", () => {
  const themeOption = byId("reward-theme").selectedOptions[0];
  const frameOption = byId("avatar-frame").selectedOptions[0];
  const titleOption = byId("profile-title-select").selectedOptions[0];
  if (!themeOption || themeOption.disabled || !frameOption || frameOption.disabled || !titleOption || titleOption.disabled) {
    toast("Reach the level or XP requirement to unlock that style.", "error");
    return;
  }
  const theme = themeOption.value;
  const frame = frameOption.value;
  const titleId = titleOption.value;
  try {
    localStorage.setItem("study-tutor-reward-theme:" + user.id, theme);
    localStorage.setItem("study-tutor-avatar-frame:" + user.id, frame);
    localStorage.setItem("scoreup-profile-title:" + user.id, titleId);
  } catch { /* Keep this selection active for the current visit. */ }
  byId("profile-card").dataset.banner = theme;
  for (const avatar of [byId("avatar"), byId("profile-avatar-preview"), byId("profile-avatar-popover-image")]) avatar.dataset.frame = frame;
  profileStyleDialog.close();
  toast("Profile style updated.");
});

function refreshAchievementDisplay() {
  if (!user) return;
  if (progress) renderAchievementRewards(progress);
  renderProfileRewards();
}

async function refreshProgress() {
  const rawProgress = await api("progress");
  progress = {
    ...rawProgress,
    topics: (rawProgress.topics || []).filter(topic => topicIsInMaterials(topic.name)),
    history: (rawProgress.history || []).filter(attempt => topicIsInMaterials(attempt.topic))
  };
  byId("metric-attempts").textContent = progress.attemptCount;
  byId("metric-accuracy").textContent = progress.accuracy === null ? "—" : progress.accuracy + "%";
  renderDailyStudyTime();
  renderDashboardSpotlight();
  renderWeeklyXpChart();
  renderDailyTasks();
  const focus = progress.topics[0];
  byId("focus-title").textContent = focus ? "Continue: " + focus.name : "Ready for your next exam?";
  byId("focus-copy").textContent = focus
    ? "Pick up where you left off with a short practice session."
    : "Take a practice quiz to see which topics to revise first.";
  byId("quick-review").textContent = "Continue";

  renderHistory();
  renderMistakes();
  /* If the topic-to-folder map has not loaded yet, group again once it has so
     cards never stay stuck in the wrong folder bucket. */
  if (!topicFolders.length) {
    api("topic-folders").then(result => {
      const folders = Array.isArray(result?.folders) ? result.folders : [];
      if (!folders.length) return;
      topicFolders = folders;
      renderHistory();
      renderMistakes();
      renderPracticeTopicBrowser();
    }).catch(() => {});
  }

  refreshAchievementDisplay();
}

function renderDashboardSpotlight() {
  const host = byId("weakest-topics");
  host.replaceChildren();
  const weakest = (progress?.topics || []).filter(topic => Number(topic.percent) < 70)
    .sort((a, b) => Number(a.percent) - Number(b.percent)).slice(0, 3);
  if (!weakest.length) {
    host.append(element("p", progress?.topics?.length ? "No topics below 70%. Keep it up!" : "Complete a quiz to find your focus areas.", "muted small"));
    return;
  }
  for (const topic of weakest) {
    const row = element("div", "", "weakest-topic-row");
    row.append(element("strong", "Needs practice: " + topic.name + " (" + topic.percent + "%)"));
    row.append(action("Practice Now", () => practiceTopic(topic.name), "button primary small-button"));
    host.append(row);
  }
}

/* Remembers the topic picked inside each history folder. */
const historyFolderTopic = new Map();

function renderHistory() {
  const attempts = Array.isArray(progress?.history) ? progress.history : [];

  /* Folder -> topic browser, the same shape as practice and the notebook. */
  renderHistoryTopicBrowser(attempts.filter(Boolean));

  const list = byId("history-list");
  list.replaceChildren();
  const activeTopic = [...historyFolderTopic.values()][0] || "";
  if (activeTopic) {
    const topicAttempts = attempts.filter(attempt => String(attempt?.topic || "").toLowerCase() === activeTopic.toLowerCase());
    const latestAttempt = topicAttempts[0];
    if (latestAttempt) list.append(attemptReviewCard(latestAttempt));
  }
  status("history-status");
}

/* The folder -> topic browser above the history list. */
function renderHistoryTopicBrowser(attempts) {
  const host = byId("history-topic-browser");
  if (!host) return;
  const previousOpen = new Map([...host.querySelectorAll("details")].map(node => [node.dataset.folder, node.open]));
  host.replaceChildren();
  if (!attempts.length) {
    host.append(element("p", "Your topics appear here after your first quiz.", "muted small"));
    return;
  }
  const groups = groupByFolder(attempts.map(attempt => ({ topic: String(attempt.topic || "").trim(), attempt })));
  const tree = element("div", "", "folder-tree");
  for (const group of groups) {
    const details = element("details", "", "folder-tree-node");
    details.dataset.folder = group.folder;
    details.open = previousOpen.has(group.folder) ? previousOpen.get(group.folder) : false;
    details.addEventListener("toggle", () => {
      if (details.open || !historyFolderTopic.has(group.folder)) return;
      historyFolderTopic.clear();
      renderHistory();
    });
    const summary = element("summary", "", "folder-tree-summary");
    summary.append(element("span", group.folder, "folder-tree-name"));
    const topicsInGroup = [...new Set(group.items.map(entry => String(entry.topic || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    summary.append(element("span", topicsInGroup.length + (topicsInGroup.length === 1 ? " topic" : " topics"), "folder-tree-count"));
    details.append(summary);
    const body = element("div", "", "folder-tree-topics");
    for (const topic of topicsInGroup) {
      const selected = (historyFolderTopic.get(group.folder) || "").toLowerCase() === topic.toLowerCase();
      const chip = action(topic, () => setHistoryTopic(group.folder, topic), "folder-tree-topic folder-topic-chip");
      chip.dataset.topic = topic;
      chip.setAttribute("aria-pressed", String(selected));
      styleTopicPill(chip, topic);
      body.append(chip);
    }
    details.append(body);
    tree.append(details);
  }
  host.append(tree);
}

function setHistoryTopic(folder, topic) {
  const wasSelected = (historyFolderTopic.get(folder) || "").toLowerCase() === topic.toLowerCase();
  historyFolderTopic.clear();
  if (topic && !wasSelected) historyFolderTopic.set(folder, topic);
  renderHistory();
  const browserNode = byId("history-topic-browser")?.querySelector('details[data-folder="' + CSS.escape(folder) + '"]');
  if (browserNode) browserNode.open = true;
}

function practiceTopic(topic) {
  go("practice");
  const option = [...topicSelect.options].find(item => item.value.toLowerCase() === topic.toLowerCase());
  if (option) {
    selectedPracticeTopics.clear(); selectedPracticeTopics.add(option.value);
    syncPracticeTopicSelect(); renderPracticeTopicBrowser();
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
  if (!file.size) return "That file is empty. Choose a file containing your study material.";
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return "Unsupported file type" + (extension ? " (." + extension + ")" : "") + ". Upload a PPT, PPTX, PDF, DOCX, TXT, PNG, JPG or WebP file.";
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
let tutorArrowOverride = "";
let tutorArrowOverrideTimer;
function updateScrollButtons() {
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  const remaining = scrollable - window.scrollY;
  const nearBottom = scrollable > 40 && remaining <= 60;
  const showTop = currentPage === "tutor" && scrollable > 40 && (tutorArrowOverride === "up" || (!tutorArrowOverride && nearBottom));
  const showBottom = currentPage === "tutor" && scrollable > 40 && (tutorArrowOverride === "down" || (!tutorArrowOverride && !nearBottom));
  for (const [button, visible] of [[backToTop, showTop], [chatToBottom, showBottom]]) {
    button.classList.toggle("is-hidden", !visible);
    button.setAttribute("aria-hidden", String(!visible));
    button.tabIndex = visible ? 0 : -1;
  }
}
window.addEventListener("scroll", updateScrollButtons, { passive: true });
window.addEventListener("resize", updateScrollButtons, { passive: true });
function moveTutorArrow(mode, top) {
  tutorArrowOverride = mode;
  clearTimeout(tutorArrowOverrideTimer);
  updateScrollButtons();
  window.scrollTo({ top, behavior: "smooth" });
  tutorArrowOverrideTimer = window.setTimeout(() => {
    tutorArrowOverride = "";
    updateScrollButtons();
  }, 900);
}
backToTop.addEventListener("click", () => moveTutorArrow("down", 0));
chatToBottom.addEventListener("click", () => {
  moveTutorArrow("up", document.documentElement.scrollHeight);
});

/* Uploads use XMLHttpRequest so the progress bar shows a real percentage. */
function uploadWithProgress(route, file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/" + route);
    request.responseType = "text";
    request.upload.addEventListener("progress", event => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    });
    request.addEventListener("load", () => {
      let payload = null;
      try { payload = JSON.parse(request.responseText); } catch { payload = null; }
      if (request.status >= 200 && request.status < 300 && payload && typeof payload === "object") {
        resolve(payload);
        return;
      }
      const message = typeof payload?.error === "string" && payload.error.trim()
        ? payload.error : "Upload failed (" + request.status + "). Please try again.";
      reject(new Error(message));
    });
    request.addEventListener("error", () => reject(new Error("Upload failed: the connection dropped before the file finished uploading.")));
    request.addEventListener("abort", () => reject(new Error("Upload cancelled.")));
    request.send(file);
  });
}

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
  const bar = byId("upload-progress");
  button.disabled = true;
  button.textContent = "Uploading…";
  bar.hidden = false;
  bar.removeAttribute("value");
  bar.max = 100;
  bar.value = 0;
  status("upload-status", "Uploading " + file.name + " (" + formatSize(file.size) + ")… Keep this page open until it finishes.");
  try {
    const topic = byId("upload-topic").value.trim();
    const folder = topic ? byId("upload-folder-select").value : "Others";
    const query = new URLSearchParams({ filename: file.name, folder, topic });
    await uploadWithProgress("material-upload?" + query, file, (loaded, total) => {
      const percent = Math.min(99, Math.round((loaded / total) * 100));
      bar.value = percent;
      status("upload-status", "Uploading " + file.name + "… " + percent + "% (" + formatSize(loaded) + " of " + formatSize(total) + ")");
    });
    bar.value = 100;
    status("upload-status", file.name + " was saved to your folder.");
    toast("Material saved.");
    clearFile();
    byId("upload-topic").value = "";
    byId("upload-folder-select").value = "Others";
    await refreshMaterials();
  } catch (error) {
    status("upload-status", error.message + " Your file was not saved — pick it again and retry.", true);
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Save material";
    setTimeout(() => {
      bar.hidden = true;
      bar.value = 0;
    }, 600);
  }
});

const generateForm = byId("generate-form");
generateForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = byId("generate-submit");
  const topic = byId("material-quiz-topic").value;
  const item = materialData.items.find(material => material.topic === topic
    && String(material.folder).toLowerCase() === byId("material-quiz-folder").value.toLowerCase());
  if (!item) { status("generate-status", "Choose a folder and topic that has a saved file.", true); return; }
  button.disabled = true;
  status("generate-status", "Generating questions with AI…");
  try {
    const query = new URLSearchParams({
      id: item.id,
      count: generateForm.elements.count.value,
      type: generateForm.elements.type.value
    });
    const result = await api("material-generate?" + query, post(""));
    status("generate-status", result.added + " questions added for " + result.topic + ".");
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
/* AI question generator (topic in, quiz questions out — no file needed) */
/* ------------------------------------------------------------------ */

const topicGenerateForm = byId("topic-generate-form");
topicGenerateForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = byId("topic-generate-submit");
  if (button.disabled) return;
  const topic = byId("generate-topic").value.trim();
  const folder = byId("generated-quiz-folder").value;
  const count = byId("generate-count").value;
  const type = byId("generate-type").value;
  const instructions = byId("generate-instructions").value.trim();
  if (!folder) {
    status("topic-generate-status", "Choose a folder to save this quiz in.", true);
    byId("generated-quiz-folder").focus();
    return;
  }
  if (!topic) {
    status("topic-generate-status", "Type a topic first, for example “Java loops” or “Photosynthesis”.", true);
    byId("generate-topic").focus();
    return;
  }
  setSubmitBusy(button, true, "Writing questions…");
  status("topic-generate-status", "Creating " + count + " questions about " + topic + "…");
  try {
    const query = new URLSearchParams({ topic, count, type, folder, instructions });
    const result = await api("generate-slides?" + query, post(""));
    if (Number(result.added) > 0) markTopicQuizGenerated();
    status("topic-generate-status", result.added + " questions saved in " + folder + ".");
    toast(result.added + " questions generated for " + result.topic + ".");
    byId("generate-topic").value = "";
    byId("generate-instructions").value = "";
    /* New questions must appear everywhere at once: the bank, topic pickers and practice. */
    await refreshBank();
    await refreshMaterials();
    await refreshFavorites();
    await refreshProgress();
  } catch (error) {
    status("topic-generate-status", error.message, true);
    toast(error.message, "error");
  } finally {
    setSubmitBusy(button, false);
  }
});

/* ------------------------------------------------------------------ */
/* Practice quiz                                                       */
/* ------------------------------------------------------------------ */

practiceForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (quiz) return;
  dismissQuizPetReaction();
  const button = byId("start-practice");
  const topics = topicSelect.selectedOptions?.length ? [...topicSelect.selectedOptions].map(option => option.value).filter(Boolean) : [];
  const favorites = topics.includes(FAVORITES_TOPIC);
  const mode = practiceForm.elements.mode.value;
  const customMinutes = Number(practiceForm.elements.customMinutes.value);
  const seconds = mode === "custom" ? customMinutes * 60 : Number(mode);
  if (!topics.length || (!TIMER_CHOICES.includes(seconds) && mode !== "custom")
      || (mode === "custom" && (!Number.isInteger(customMinutes) || customMinutes < 1 || customMinutes > 60))) {
    status("practice-status", "Choose topics and a timer.", true);
    return;
  }
  const limit = !favorites && topics.length === 1 && quickTopic === topics[0] ? "5" : "0";
  quickTopic = null;
  button.disabled = true;
  status("practice-status", "Starting quiz…");
  try {
    const params = new URLSearchParams({ seconds, limit });
    topics.forEach(topic => params.append("topic", topic));
    const started = await api("practice", post(params));
    quiz = { ...started, index: 0, end: Date.now() + started.seconds * 1000, favoritePractice: favorites };
    startStudyTimeTracking();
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
byId("review-mistakes").addEventListener("click", () => {
  byId("quiz-card").hidden = true;
});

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
    status("quiz-feedback", (result.correct ? "Correct. " : "Review this answer. ") + result.explanation, !result.correct);
    byId("next-question").textContent = result.finished ? "Finish quiz" : "Next question";
    answerForm.elements.typed.disabled = true;
    const expected = (result.expected || "").trim();
    const expectedLetter = /^[A-Da-d]/.test(expected) ? expected[0].toUpperCase() : null;
    document.querySelectorAll("#quiz-options .quiz-option").forEach(label => {
      const letter = label.querySelector("input").value.toUpperCase();
      label.classList.add("reviewed");
      label.querySelector("input").disabled = true;
      // A text label carries the meaning so colour is never the only signal.
      if (letter === expectedLetter) {
        label.classList.add("correct");
        label.append(element("span", result.correct ? "Your answer — correct" : "Correct answer", "option-status is-correct"));
      } else if (!result.correct && letter === answer.toUpperCase()) {
        label.classList.add("wrong");
        label.append(element("span", "Your answer — wrong", "option-status is-wrong"));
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
  byId("start-practice").disabled = !selectedPracticeTopics.size && topicSelect.value !== FAVORITES_TOPIC;
}

function dismissQuizPetReaction() {
  window.clearTimeout(quizPetReactionTimer);
  if (!quizPetReactionCard || quizPetReactionCard.hidden) return;
  quizPetReactionCard.classList.add("is-dismissing");
  window.setTimeout(() => {
    quizPetReactionCard.hidden = true;
    quizPetReactionCard.dataset.mood = "";
    quizPetReactionCard.classList.remove("is-dismissing");
    quizPetReactionMood = "";
  }, 190);
}

function showQuizPetReaction(result, hasMistakes) {
  const score = Number(result.score) || 0;
  const total = Number(result.total) || 0;
  const accuracy = total > 0 ? score / total : 0;
  const mood = total > 0 && score === total ? "perfect" : accuracy >= .5 ? "medium" : "low";
  const lines = {
    perfect: ["Bravo! Full marks!", "Genius mode unlocked!", "Unstoppable!"],
    medium: ["Nice try! Almost perfect—let’s review the mistakes!", "Great effort! A quick review will make it even stronger!"],
    low: ["Ouch... let’s check the Mistake Notebook together!", "Don’t give up yet—round two?", "Every try helps you learn. Let’s review together!"]
  };
  quizPetReactionMood = mood;
  petVisualState = readPetState();
  quizPetReactionCard.dataset.mood = mood;
  byId("quiz-pet-reaction-message").textContent = lines[mood][Math.floor(Math.random() * lines[mood].length)];
  byId("quiz-pet-reaction-review").hidden = !hasMistakes;
  quizPetReactionCard.classList.remove("is-dismissing");
  quizPetReactionCard.hidden = false;
  window.clearTimeout(quizPetReactionTimer);
  quizPetReactionTimer = window.setTimeout(dismissQuizPetReaction, 12000);
}

byId("quiz-pet-reaction-close").addEventListener("click", dismissQuizPetReaction);
byId("quiz-pet-reaction-continue").addEventListener("click", dismissQuizPetReaction);
byId("quiz-pet-reaction-review").addEventListener("click", () => {
  dismissQuizPetReaction();
  byId("review-mistakes").click();
});

function showResult(result) {
  recordCompletedQuiz(result, Boolean(quiz?.favoritePractice));
  recordStudyDay();
  resetQuiz();
  byId("quiz-step").textContent = result.topic;
  byId("quiz-timer").textContent = "";
  byId("quiz-progress").value = byId("quiz-progress").max;
  byId("quiz-question").textContent = result.score + " / " + result.total + " marks";
  const hasMistakes = Array.isArray(result.mistakes) && result.mistakes.length > 0;
  status("quiz-feedback", "Quiz saved." + (hasMistakes ? " Review missed questions in your notebook." : " Every answer was correct."));
  byId("review-mistakes").hidden = !hasMistakes;
  showQuizPetReaction(result, hasMistakes);
  byId("quit-quiz").hidden = false;
  byId("quit-quiz").textContent = "Close";
  toast("Quiz saved · " + result.score + "/" + result.total + " marks · +10 XP.");
  const streakCard = document.querySelector(".streak-metric");
  streakCard?.classList.remove("is-celebrating");
  void streakCard?.offsetWidth;
  streakCard?.classList.add("is-celebrating");
  window.setTimeout(() => streakCard?.classList.remove("is-celebrating"), 900);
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
    refreshAchievementDisplay();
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
    const remove = action("", () => {
      remove.hidden = true;
      confirmDelete.hidden = false;
      cancel.hidden = false;
      open.disabled = true;
    }, "button ghost icon-button chat-history-delete");
    setTrashIcon(remove);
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
  refreshAchievementDisplay();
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


document.querySelectorAll("#tutor-suggestions, #tutor-quick-prompts").forEach(host => {
  host.addEventListener("click", event => {
    const chip = event.target.closest("[data-suggest]");
    if (!chip) return;
    tutorForm.elements.prompt.value = chip.dataset.suggest;
    tutorForm.elements.prompt.focus();
  });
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
    const search = currentPage === "materials" ? byId("generate-topic") : null;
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
