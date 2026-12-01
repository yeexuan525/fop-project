"use strict";

const byId = id => document.getElementById(id);
const authForm = byId("auth-form");
const generateForm = byId("generate-form");
const practiceForm = byId("practice-form");
const answerForm = byId("answer-form");
const tutorForm = byId("tutor-form");
const topicSelect = practiceForm.elements.topic;
const pages = [...document.querySelectorAll("[data-page]")];
let authMode = "login";
let user;
let progress;
let quiz;
let quickTopic;
let timer;
let busy = false;
let explainPrompt = "";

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

function action(text, handler) {
  const button = element("button", text, "button ghost");
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function setPage(scroll = false) {
  const requested = location.hash.slice(1);
  const page = pages.find(link => link.dataset.page === requested) || pages[0];
  for (const link of pages) {
    byId(link.dataset.page).hidden = link !== page;
    if (link === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  byId("page-name").textContent = page.textContent.trim().replace(/^\S+\s+/, "");
  if (scroll) window.scrollTo(0, 0);
}

function go(page) {
  if (location.hash === "#" + page) setPage(true);
  else location.hash = page;
}

window.addEventListener("hashchange", () => setPage(true));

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

async function refreshBank(preferred = topicSelect.value) {
  const questions = await api("questions");
  const topics = new Map();
  for (const item of questions) topics.set(item.topic.toLowerCase(), item.topic);
  topicSelect.replaceChildren();
  const topicNames = [...topics.values()].sort((a, b) => a.localeCompare(b));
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
    topicSelect.value = topics.get(preferred.toLowerCase()) || topicNames[0];
  }
  const bank = byId("bank");
  bank.replaceChildren();
  for (const item of questions) {
    bank.append(listItem(item.id + " · " + item.topic, [item.prompt]));
  }
  if (!questions.length) bank.append(element("p", "No questions yet. Add material to generate your first quiz.", "muted"));
  byId("start-practice").disabled = !topicNames.length || Boolean(quiz);
}

async function refreshProgress() {
  progress = await api("progress");
  byId("metric-attempts").textContent = progress.attemptCount;
  byId("metric-accuracy").textContent = progress.accuracy === null ? "—" : progress.accuracy + "%";
  byId("metric-topics").textContent = progress.topics.length;
  const heatmap = byId("heatmap");
  const recommendations = byId("recommendations");
  const history = byId("history-list");
  const mistakes = byId("mistake-list");
  heatmap.replaceChildren();
  recommendations.replaceChildren();
  history.replaceChildren();
  mistakes.replaceChildren();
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
    ? "Spend five minutes on your lowest-scoring topic, starting with questions you missed."
    : "Take a practice quiz to see which topics to revise first.";
  byId("quick-review").textContent = focus ? "Start quick review" : "Go to practice";
  for (const attempt of progress.history) {
    history.append(listItem(attempt.topic + " · " + attempt.score + "/" + attempt.total + " marks", [attempt.id]));
    for (const mistake of attempt.mistakes) {
      const item = listItem(mistake.prompt, [
        attempt.topic + " · " + attempt.id,
        "Your answer: " + (mistake.answer || "Unanswered"),
        "Correct answer: " + mistake.expected
      ]);
      item.append(action("Explain with AI tutor", () => openTutor(mistakePrompt(mistake))));
      mistakes.append(item);
    }
  }
  if (!history.children.length) history.append(element("p", "Your completed attempts will appear here.", "muted"));
  if (!mistakes.children.length) mistakes.append(element("p", "Missed questions will appear here after a quiz.", "muted"));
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
  if (option) topicSelect.value = option.value;
  else status("practice-status", "There are no questions left for this topic.", true);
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
    status("practice-status", "Finish the current quiz before starting quick review.");
    return;
  }
  quickTopic = topicSelect.value;
  practiceForm.elements.seconds.value = "300";
  practiceForm.requestSubmit();
});

generateForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = generateForm.querySelector("button");
  const { topic, count, material, notes } = generateForm.elements;
  const file = material.files[0];
  byId("generated-link").hidden = true;
  if (!file && !notes.value.trim()) {
    status("generate-status", "Choose a file or paste your notes first.", true);
    return;
  }
  if (file && file.size > 10 * 1024 * 1024) {
    status("generate-status", "Choose a file no larger than 10 MB.", true);
    return;
  }
  if (file && notes.value.trim()) {
    status("generate-status", "Remove the file or clear the notes to choose one source.", true);
    return;
  }
  button.disabled = true;
  status("generate-status", "Generating questions with Gemini…");
  try {
    const query = new URLSearchParams({ topic: topic.value, count: count.value, filename: file?.name || "" });
    const result = await api("generate-material?" + query, post(file || notes.value));
    status("generate-status", "Saved " + result.added + " new " + (result.added === 1 ? "question" : "questions") + " for " + result.topic + ".");
    const link = byId("generated-link");
    link.hidden = false;
    link.onclick = () => practiceTopic(result.topic);
    await refreshBank(result.topic);
  } catch (error) {
    status("generate-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});

byId("delete-form").addEventListener("submit", async event => {
  event.preventDefault();
  const field = event.currentTarget.elements.id;
  const button = event.currentTarget.querySelector("button");
  const id = field.value.trim();
  if (!id || !window.confirm("Delete " + id + " from the shared question bank?")) return;
  button.disabled = true;
  try {
    await api("delete?" + new URLSearchParams({ id }), post());
    field.value = "";
    status("bank-status", "Deleted " + id + ".");
    await refreshBank();
  } catch (error) {
    status("bank-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});

practiceForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (quiz) return;
  const button = byId("start-practice");
  const topic = topicSelect.value;
  const seconds = practiceForm.elements.seconds.value;
  const limit = quickTopic === topic ? "5" : "0";
  quickTopic = null;
  button.disabled = true;
  status("practice-status", "Starting quiz…");
  try {
    const started = await api("practice", post(new URLSearchParams({ topic, seconds, limit })));
    quiz = { ...started, index: 0, end: Date.now() + started.seconds * 1000 };
    byId("quiz-card").hidden = false;
    byId("review-mistakes").hidden = true;
    status("practice-status");
    renderQuestion();
    tick();
    if (started.seconds) timer = window.setInterval(tick, 250);
  } catch (error) {
    status("practice-status", error.message, true);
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
  byId("check-answer").disabled = false;
  byId("next-question").hidden = true;
  byId("retry-finish").hidden = true;
  byId("explain-answer").hidden = true;
  status("quiz-feedback");
}

function tick() {
  if (!quiz || !quiz.seconds) {
    byId("quiz-timer").textContent = "Untimed";
    return;
  }
  const remaining = Math.max(0, Math.ceil((quiz.end - Date.now()) / 1000));
  byId("quiz-timer").textContent = Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0");
  if (remaining === 0 && !busy) {
    clearInterval(timer);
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
      answerForm.hidden = true;
      byId("next-question").hidden = false;
      status("quiz-feedback", result.correct ? "Correct!" : "Correct answer: " + result.expected, !result.correct);
      if (!result.correct) {
        explainPrompt = mistakePrompt({ prompt: question.prompt, answer, expected: result.expected });
        byId("explain-answer").hidden = false;
      }
      byId("next-question").focus();
    }
  } catch (error) {
    status("quiz-feedback", error.message, true);
  } finally {
    busy = false;
    button.disabled = false;
  }
});

function resetQuiz() {
  clearInterval(timer);
  quiz = null;
  answerForm.hidden = true;
  byId("retry-finish").hidden = true;
  byId("next-question").hidden = true;
  byId("explain-answer").hidden = true;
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
  if (!byId("practice").hidden) byId("quiz-question").focus();
  refreshProgress().catch(error => status("app-status", error.message, true));
}

byId("next-question").addEventListener("click", () => {
  if (!quiz) return;
  quiz.index++;
  renderQuestion();
});

function mistakePrompt(mistake) {
  return "Explain the correct answer and give a short study tip.\nQuestion: " + mistake.prompt
    + "\nMy answer: " + (mistake.answer || "Unanswered") + "\nCorrect answer: " + mistake.expected;
}

function openTutor(prompt) {
  tutorForm.elements.prompt.value = prompt.slice(0, 3000);
  byId("tutor-answer").hidden = true;
  status("tutor-status");
  go("tutor");
}

byId("explain-answer").addEventListener("click", () => openTutor(explainPrompt));

tutorForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = tutorForm.querySelector("button");
  const out = byId("tutor-answer");
  button.disabled = true;
  out.hidden = true;
  status("tutor-status", "Asking the tutor…");
  try {
    const result = await api("ai", post(tutorForm.elements.prompt.value));
    out.textContent = result.answer;
    out.hidden = false;
    status("tutor-status");
  } catch (error) {
    status("tutor-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});

fetch("/api/me").then(response => response.ok ? response.json() : null)
  .then(account => { if (account) return enterWorkspace(account); })
  .catch(() => status("auth-status", "The Java server is unavailable. Refresh to try again.", true));
