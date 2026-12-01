let currentUserId = "";
let quizList = [];
let qIndex = 0;
let earnedMarks = 0;
let totalMarks = 0;
let lastWrongPrompt = "";
let lastWrongAns = "";
let lastRightAns = "";

async function signUp() {
  const id = document.getElementById("regId").value;
  const name = document.getElementById("regName").value;
  const pw = document.getElementById("regPw").value;
  const res = await fetch(`/api/signup?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}&pw=${encodeURIComponent(pw)}`);
  const parts = (await res.text()).split("|");
  if (parts[0] === "OK") {
    enterApp(parts[1], parts[2]);
  } else {
    document.getElementById("authMsg").innerText = parts[1];
  }
}

async function login() {
  const id = document.getElementById("loginId").value;
  const pw = document.getElementById("loginPw").value;
  const res = await fetch(`/api/login?id=${encodeURIComponent(id)}&pw=${encodeURIComponent(pw)}`);
  const parts = (await res.text()).split("|");
  if (parts[0] === "OK") {
    enterApp(parts[1], parts[2]);
  } else {
    document.getElementById("authMsg").innerText = parts[1];
  }
}

function enterApp(userId, name) {
  currentUserId = userId;
  document.getElementById("authBox").classList.add("hidden");
  document.getElementById("appBox").classList.remove("hidden");
  document.getElementById("welcomeHeader").innerText = `Welcome, ${name} (${userId})`;
  loadBank();
}

async function generateFromSlides() {
  const topic = document.getElementById("slideTopic").value;
  const count = document.getElementById("slideCount").value || 5;
  const slides = document.getElementById("slideNotes").value;
  const status = document.getElementById("slideStatus");
  status.innerText = `Asking Gemini AI to generate ${count} questions...`;

  const res = await fetch(`/api/generate-slides?topic=${encodeURIComponent(topic)}&count=${encodeURIComponent(count)}`, {
    method: "POST",
    body: slides
  });
  const parts = (await res.text()).split("|");
  status.innerText = parts[1] || parts[0];
  if (parts[0] === "OK") {
    document.getElementById("quizTopic").value = topic;
    loadBank();
  }
}

async function startQuiz() {
  const topic = document.getElementById("quizTopic").value;
  const res = await fetch(`/api/questions?topic=${encodeURIComponent(topic)}`);
  const text = await res.text();
  quizList = text.trim() ? text.trim().split("\n") : [];

  if (quizList.length === 0) {
    document.getElementById("quizArea").innerText = "No questions found for topic: " + topic;
    return;
  }
  qIndex = 0;
  earnedMarks = 0;
  totalMarks = 0;
  document.getElementById("answerBar").classList.remove("hidden");
  document.getElementById("aiOutput").classList.add("hidden");
  showQuestion();
}

function showQuestion() {
  const p = quizList[qIndex].split("|");
  let display = `Question ${qIndex + 1} of ${quizList.length}\n\n`;
  if (p[0] === "MCQ") {
    display += `[MCQ - 1 Mark] ${p[3]}\nA. ${p[4]}\nB. ${p[5]}\nC. ${p[6]}\nD. ${p[7]}`;
  } else {
    display += `[Fill in the Blank - 2 Marks] ${p[3]}`;
  }
  document.getElementById("quizArea").innerText = display;
  document.getElementById("answerInput").value = "";
}

async function submitAnswer() {
  const userAns = document.getElementById("answerInput").value.trim();
  if (!userAns) return alert("Please enter an answer first.");

  const p = quizList[qIndex].split("|");
  const isMCQ = p[0] === "MCQ";
  const points = isMCQ ? 1 : 2;
  const correctAns = isMCQ ? p[8] : p[4];
  totalMarks += points;

  if (userAns.toLowerCase() === correctAns.toLowerCase()) {
    earnedMarks += points;
    document.getElementById("aiExplainBtn").classList.add("hidden");
    alert(`Correct! (+${points} marks)`);
  } else {
    lastWrongPrompt = p[3];
    lastWrongAns = userAns;
    lastRightAns = correctAns;
    document.getElementById("aiExplainBtn").classList.remove("hidden");
    alert(`Incorrect! Correct answer: ${correctAns}`);
  }

  qIndex++;
  if (qIndex < quizList.length) {
    showQuestion();
  } else {
    document.getElementById("answerBar").classList.add("hidden");
    const topic = document.getElementById("quizTopic").value;
    await fetch(`/api/submit?userId=${currentUserId}&topic=${encodeURIComponent(topic)}&score=${earnedMarks}&total=${totalMarks}`);
    document.getElementById("quizArea").innerText = `Quiz Completed! Marks: ${earnedMarks} / ${totalMarks} (Saved to results.txt)`;
  }
}

async function askAIExplain() {
  const out = document.getElementById("aiOutput");
  out.classList.remove("hidden");
  out.innerText = "Asking Gemini AI Tutor...";
  const prompt = `Explain briefly why '${lastWrongAns}' is wrong and '${lastRightAns}' is right for: ${lastWrongPrompt}`;
  const res = await fetch(`/api/ai?prompt=${encodeURIComponent(prompt)}`);
  out.innerText = await res.text();
}

async function loadBank() {
  const res = await fetch("/api/questions");
  document.getElementById("bankArea").innerText = await res.text() || "No questions saved yet.";
}

async function deleteQuestion() {
  const id = document.getElementById("delId").value;
  const res = await fetch(`/api/delete?id=${encodeURIComponent(id)}`);
  alert(await res.text());
  loadBank();
}

async function exportReport() {
  const res = await fetch(`/api/report?userId=${currentUserId}`);
  alert(await res.text());
}

function logout() {
  location.reload();
}

function loadSlideFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    document.getElementById("slideNotes").value = e.target.result;
    document.getElementById("slideStatus").innerText = `Loaded file: ${file.name}`;
  };
  reader.readAsText(file);
}
