package fop;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Locale;
import java.util.UUID;

import static fop.AIHelper.quote;

public class WebServer {
    private static final QuizManager MANAGER = new QuizManager();
    private static final FileManager FILES = new FileManager();
    private static final AIHelper AI = new AIHelper();
    private static final long SESSION_LIFETIME = 8 * 60 * 60 * 1000L;
    /** Longest practice timer offered in the UI: 1 hour. */
    private static final int MAX_SECONDS = 3600;
    private static Session[] sessions = new Session[16];
    private static int sessionCount;

    private static final class Session {
        final String token = UUID.randomUUID().toString();
        final User user;
        final long expires = System.currentTimeMillis() + SESSION_LIFETIME;
        Practice practice;
        Session(User user) { this.user = user; }
    }

    private static final class Practice {
        final String id = UUID.randomUUID().toString();
        final String topic;
        final Question[] questions;
        final String[] answers;
        final long deadline;
        int nextQuestion;
        QuizAttempt result;

        Practice(String topic, Question[] questions, int seconds) {
            this.topic = topic;
            this.questions = questions;
            answers = new String[questions.length];
            deadline = seconds == 0 ? 0 : System.currentTimeMillis() + seconds * 1000L;
        }
        boolean expired() { return deadline != 0 && System.currentTimeMillis() >= deadline; }
    }

    public static void main(String[] args) throws IOException {
        FILES.loadAllData(MANAGER);
        int port = args.length == 0 ? 8080 : Integer.parseInt(args[0]);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.createContext("/", WebServer::serveFrontend);
        server.createContext("/api/", WebServer::handleApi);
        server.start();
        System.out.println("Open http://localhost:" + port + " in your browser.");
    }

    private static void serveFrontend(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        String file = switch (path) {
            case "/", "/index.html" -> "index.html";
            case "/style.css" -> "style.css";
            case "/app.js" -> "app.js";
            default -> null;
        };
        if (file == null || !exchange.getRequestMethod().equals("GET")) {
            send(exchange, 404, "text/plain", "Not found");
            return;
        }
        String type = file.endsWith(".css") ? "text/css" : file.endsWith(".js") ? "application/javascript" : "text/html";
        send(exchange, 200, type, Files.readString(Path.of("frontend", file)));
    }

    private static void handleApi(HttpExchange exchange) throws IOException {
        String route = exchange.getRequestURI().getPath().substring(5);
        String method = exchange.getRequestMethod();
        boolean get = switch (route) {
            case "me", "questions", "progress", "report" -> true;
            default -> false;
        };
        if (!method.equals(get ? "GET" : "POST")) {
            exchange.getResponseHeaders().set("Allow", get ? "GET" : "POST");
            error(exchange, 405, "Use " + (get ? "GET" : "POST") + " for this request.");
            return;
        }
        try {
            Session session = findSession(exchange);
            if (route.equals("login") || route.equals("signup")) {
                authenticate(exchange, route.equals("signup"));
                return;
            }
            if (session == null) {
                error(exchange, 401, "Sign in to continue.");
                return;
            }
            String query = exchange.getRequestURI().getRawQuery();
            switch (route) {
                case "me" -> json(exchange, userJson(session.user));
                case "logout" -> {
                    for (int i = 0; i < sessionCount; i++) {
                        if (sessions[i] == session) removeSession(i);
                    }
                    exchange.getResponseHeaders().add("Set-Cookie", cookie("", 0));
                    json(exchange, "{}");
                }
                case "questions" -> json(exchange, bankJson(getParam(query, "topic")));
                case "generate-slides", "generate-material" -> generate(exchange, query);
                case "practice" -> startPractice(exchange, session);
                case "answer" -> answer(exchange, session, query);
                case "submit" -> json(exchange, finish(session, requirePractice(session, query)));
                case "abandon" -> abandon(exchange, session, query);
                case "progress" -> json(exchange, StudyProgress.forUser(MANAGER, session.user.getUserId()));
                case "ai" -> {
                    String prompt = readText(exchange, 12_000).strip();
                    if (prompt.isEmpty()) throw new InvalidQuizInputException("Enter a question for the tutor.");
                    json(exchange, "{\"answer\":" + quote(AI.ask("Act as a student study tutor. Explain clearly and briefly.\n" + prompt)) + "}");
                }
                case "delete" -> {
                    Question[] previous = Arrays.copyOf(MANAGER.getQuestions(), MANAGER.getQuestionCount());
                    String id = getParam(query, "id");
                    Question removed = null;
                    for (Question question : previous) {
                        if (question.getQuestionId().equalsIgnoreCase(id.strip())) removed = question;
                    }
                    MANAGER.deleteQuestion(id);
                    try {
                        FILES.writeQuestions(MANAGER);
                    } catch (IOException e) {
                        MANAGER.restoreQuestions(previous);
                        throw e;
                    }
                    json(exchange, removed == null ? "{}" : "{\"removed\":" + questionJson(removed) + "}");
                }
                case "restore" -> {
                    String payload = readText(exchange, 8192).strip();
                    Question restored = QuizManager.fromFileLine(payload.replace("\\n", "\n"));
                    if (restored == null) throw new InvalidQuizInputException("That question could not be restored.");
                    if (!MANAGER.restoreQuestion(restored)) {
                        throw new InvalidQuizInputException("That question is already in the bank.");
                    }
                    try {
                        FILES.writeQuestions(MANAGER);
                    } catch (IOException e) {
                        throw new InvalidQuizInputException("The question could not be saved: " + e.getMessage());
                    }
                    json(exchange, "{\"restored\":" + quote(restored.getQuestionId()) + "}");
                }
                case "report" -> {
                    Path report = Path.of(FILES.exportStudyReport(MANAGER, session.user.getUserId()));
                    exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"study_report.txt\"");
                    send(exchange, 200, "text/plain", Files.readString(report));
                }
                default -> error(exchange, 404, "This study tool was not found.");
            }
        } catch (IllegalArgumentException e) {
            error(exchange, 400, "Check the number or form values and try again.");
        } catch (InvalidQuizInputException e) {
            error(exchange, 400, e.getMessage());
        } catch (AIServiceException e) {
            error(exchange, 503, e.getMessage());
        } catch (IOException e) {
            error(exchange, 500, "The server could not read or save the data. Try again.");
        }
    }

    private static void authenticate(HttpExchange exchange, boolean signup) throws IOException, InvalidQuizInputException {
        String form = readText(exchange, 4096);
        String id = getParam(form, "id").strip();
        String password = getParam(form, "pw");
        String name = getParam(form, "name").strip();
        if (id.length() > 150 || name.length() > 100 || password.length() > 128
                || id.matches("(?s).*[|\\p{Cntrl}].*") || name.matches("(?s).*[|\\p{Cntrl}].*")) {
            throw new InvalidQuizInputException("Enter a valid account ID, display name and password.");
        }
        User user;
        if (signup) {
            if (!id.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")) {
                throw new InvalidQuizInputException("Use a valid email address such as your Gmail or Siswamail.");
            }
            if (password.length() < 8) throw new InvalidQuizInputException("Use a password with at least 8 characters.");
            user = MANAGER.signUp(id, name, password);
            try {
                FILES.writeUsers(MANAGER);
            } catch (IOException e) {
                MANAGER.discardLastUser();
                throw e;
            }
        } else {
            user = MANAGER.login(id, password);
        }
        Session prior = findSession(exchange);
        if (prior != null) {
            for (int i = 0; i < sessionCount; i++) if (sessions[i] == prior) removeSession(i);
        }
        if (sessionCount == sessions.length) sessions = Arrays.copyOf(sessions, sessions.length * 2);
        Session session = new Session(user);
        sessions[sessionCount++] = session;
        exchange.getResponseHeaders().add("Set-Cookie", cookie(session.token, SESSION_LIFETIME / 1000));
        json(exchange, userJson(user));
    }

    private static Session findSession(HttpExchange exchange) {
        String headers = exchange.getRequestHeaders().getFirst("Cookie");
        String token = "";
        if (headers != null) {
            for (String header : headers.split(";")) {
                if (header.strip().startsWith("study_session=")) token = header.strip().substring(14);
            }
        }
        long now = System.currentTimeMillis();
        for (int i = sessionCount - 1; i >= 0; i--) {
            if (sessions[i].expires <= now) removeSession(i);
            else if (sessions[i].token.equals(token)) return sessions[i];
        }
        return null;
    }

    private static void removeSession(int index) {
        sessions[index] = sessions[--sessionCount];
        sessions[sessionCount] = null;
    }

    private static String cookie(String value, long seconds) {
        return "study_session=" + value + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + seconds;
    }

    private static String userJson(User user) {
        return "{\"id\":" + quote(user.getUserId()) + ",\"name\":" + quote(user.getName()) + "}";
    }

    private static void generate(HttpExchange exchange, String query)
            throws IOException, InvalidQuizInputException, AIServiceException {
        String topic = getParam(query, "topic").strip();
        String quantity = getParam(query, "count");
        int count = quantity.isEmpty() ? 5 : Integer.parseInt(quantity);
        String filename = getParam(query, "filename").toLowerCase(Locale.ROOT);
        byte[] pdf = null;
        String text = null;
        if (filename.isEmpty()) text = readText(exchange, LearningMaterial.TEXT_LIMIT * 4);
        else {
            byte[] data = readBytes(exchange, LearningMaterial.FILE_LIMIT);
            String extension = filename.substring(filename.lastIndexOf('.') + 1);
            if (extension.equals("pdf")) {
                if (!LearningMaterial.isPdf(data)) throw new InvalidQuizInputException("This file does not have a valid PDF header.");
                pdf = data;
            } else text = LearningMaterial.readText(extension, data);
        }
        int previousCount = MANAGER.getQuestionCount();
        String type = getParam(query, "type").toLowerCase(Locale.ROOT);
        if (!type.equals("mcq") && !type.equals("fill") && !type.equals("mixed")) type = "mixed";
        int added;
        try {
            added = MANAGER.generateFromMaterial(topic, text, pdf, count, type, AI);
        } catch (AIServiceException e) {
            MANAGER.discardAddedQuestions(previousCount);
            throw e;
        }
        try {
            FILES.writeQuestions(MANAGER);
        } catch (IOException e) {
            MANAGER.discardAddedQuestions(previousCount);
            throw e;
        }
        json(exchange, "{\"added\":" + added + ",\"type\":" + quote(type) + ",\"topic\":" + quote(topic) + "}");
    }

    private static void startPractice(HttpExchange exchange, Session session) throws IOException, InvalidQuizInputException {
        String form = readText(exchange, 4096);
        String topic = getParam(form, "topic").strip();
        int seconds = Integer.parseInt(getParam(form, "seconds"));
        int limit = Integer.parseInt(getParam(form, "limit"));
        if (seconds < 0 || seconds > MAX_SECONDS || limit < 0 || limit > 20) {
            throw new InvalidQuizInputException("Choose a valid practice time and question limit.");
        }
        Question[] all = MANAGER.getQuestionsByTopic(topic);
        if (all.length == 0) throw new InvalidQuizInputException("This topic has no questions yet.");
        Question[] selected = all;
        if (limit != 0) {
            selected = new Question[Math.min(limit, all.length)];
            int found = 0;
            QuizAttempt[] history = MANAGER.getAttempts();
            for (int i = MANAGER.getAttemptCount() - 1; i >= 0 && found < selected.length; i--) {
                QuizAttempt attempt = history[i];
                if (!attempt.getUserId().equalsIgnoreCase(session.user.getUserId()) || !attempt.getTopic().equalsIgnoreCase(topic)) continue;
                for (QuizAttempt.Mistake mistake : attempt.getMistakes()) {
                    for (Question question : all) {
                        if (question.getPrompt().equals(mistake.prompt()) && !contains(selected, question)) {
                            selected[found++] = question;
                            break;
                        }
                    }
                    if (found == selected.length) break;
                }
            }
            for (Question question : all) {
                if (found == selected.length) break;
                if (!contains(selected, question)) selected[found++] = question;
            }
        }
        Practice practice = new Practice(all[0].getTopic(), selected, seconds);
        session.practice = practice;
        json(exchange, "{\"id\":" + quote(practice.id) + ",\"seconds\":" + seconds
                + ",\"deadline\":" + practice.deadline + ",\"longest\":" + MAX_SECONDS
                + ",\"questions\":" + questionsJson(selected) + "}");
    }

    /** Ends an active quiz without saving a result, so the student can leave at any time. */
    private static void abandon(HttpExchange exchange, Session session, String query)
            throws IOException, InvalidQuizInputException {
        Practice practice = requirePractice(session, query);
        if (practice.result != null) {
            json(exchange, "{\"abandoned\":false}");
            return;
        }
        session.practice = null;
        json(exchange, "{\"abandoned\":true}");
    }

    private static boolean contains(Question[] list, Question value) {
        for (Question question : list) if (question == value) return true;
        return false;
    }

    private static Practice requirePractice(Session session, String query) throws InvalidQuizInputException {
        Practice practice = session.practice;
        if (practice == null || !practice.id.equals(getParam(query, "quiz"))) {
            throw new InvalidQuizInputException("Start a new practice quiz.");
        }
        return practice;
    }

    private static void answer(HttpExchange exchange, Session session, String query)
            throws InvalidQuizInputException, IOException {
        Practice practice = requirePractice(session, query);
        if (practice.result != null || practice.expired()) {
            json(exchange, finish(session, practice));
            return;
        }
        int index = Integer.parseInt(getParam(query, "index"));
        String answer = readText(exchange, 4800).strip();
        if (index < 0 || index >= practice.questions.length || index > practice.nextQuestion
                || (index < practice.nextQuestion && !answer.equals(practice.answers[index]))
                || answer.length() > 1200 || answer.isEmpty()) {
            throw new InvalidQuizInputException("Enter an answer for the current question.");
        }
        Question question = practice.questions[index];
        if (question instanceof MCQQuestion && !answer.matches("[A-Da-d]")) {
            throw new InvalidQuizInputException("Choose one of the four answers.");
        }
        if (index == practice.nextQuestion) {
            practice.answers[index] = answer;
            practice.nextQuestion++;
        }
        if (practice.nextQuestion == practice.questions.length) {
            json(exchange, finish(session, practice));
        } else {
            json(exchange, "{\"correct\":" + question.checkAnswer(answer) + ",\"expected\":" + quote(expected(question)) + "}");
        }
    }

    private static String finish(Session session, Practice practice) throws IOException, InvalidQuizInputException {
        if (practice.result != null) return StudyProgress.attemptJson(practice.result);
        if (!practice.expired() && practice.nextQuestion < practice.questions.length) {
            throw new InvalidQuizInputException("Answer all the questions before finishing.");
        }
        int score = 0;
        int total = 0;
        int missed = 0;
        QuizAttempt.Mistake[] mistakes = new QuizAttempt.Mistake[practice.questions.length];
        for (int i = 0; i < practice.questions.length; i++) {
            Question question = practice.questions[i];
            total += question.getPoints();
            if (question.checkAnswer(practice.answers[i])) score += question.getPoints();
            else mistakes[missed++] = new QuizAttempt.Mistake(question.getPrompt(),
                    answerWithOption(question, practice.answers[i]), expected(question));
        }
        QuizAttempt attempt = new QuizAttempt(MANAGER.generateNextAttemptId(), session.user.getUserId(),
                practice.topic, score, total, Arrays.copyOf(mistakes, missed));
        FILES.recordAttempt(MANAGER, attempt);
        practice.result = attempt;
        return StudyProgress.attemptJson(attempt);
    }

    private static String expected(Question question) {
        String answer = question.getCorrectAnswer();
        if (question instanceof MCQQuestion && answer.trim().matches("[A-Da-d]")) {
            return withOption(question, answer.strip().toUpperCase(Locale.ROOT));
        }
        return answer;
    }

    /** Turns a single MCQ letter such as "B" into "B. final" so the student can read it at a glance. */
    private static String withOption(Question question, String letter) {
        if (question instanceof MCQQuestion mcq) {
            String clean = letter == null ? "" : letter.strip();
            if (clean.matches("[A-Da-d]")) {
                String upper = clean.toUpperCase(Locale.ROOT);
                String[] options = mcq.getOptions();
                int at = upper.charAt(0) - 'A';
                if (at >= 0 && at < options.length) return upper + ". " + options[at];
            }
        }
        return letter;
    }

    /** Same helper for a student's own answer, leaving blanks untouched. */
    private static String answerWithOption(Question question, String answer) {
        if (answer == null || answer.isBlank()) return "";
        return withOption(question, answer);
    }

    private static String bankJson(String topic) {
        Question[] list = topic.isBlank()
                ? Arrays.copyOf(MANAGER.getQuestions(), MANAGER.getQuestionCount()) : MANAGER.getQuestionsByTopic(topic);
        return questionsJson(list);
    }

    private static String questionsJson(Question[] list) {
        StringBuilder out = new StringBuilder("[");
        for (Question question : list) {
            if (out.length() > 1) out.append(',');
            out.append(questionJson(question));
        }
        return out.append(']').toString();
    }

    /** Serialises one question so the UI can send it back to restore a deletion. */
    private static String questionJson(Question question) {
        StringBuilder out = new StringBuilder();
        out.append("{\"id\":").append(quote(question.getQuestionId())).append(",\"topic\":")
                .append(quote(question.getTopic())).append(",\"prompt\":").append(quote(question.getPrompt()))
                .append(",\"points\":").append(question.getPoints());
        if (question instanceof MCQQuestion mcq) {
            String[] options = mcq.getOptions();
            out.append(",\"options\":[").append(quote(options[0])).append(',').append(quote(options[1])).append(',')
                    .append(quote(options[2])).append(',').append(quote(options[3])).append(']');
        }
        out.append(",\"line\":").append(quote(question.toFileString()));
        return out.append('}').toString();
    }

    private static String getParam(String query, String key) {
        if (query == null) return "";
        for (String pair : query.split("&")) {
            String[] parts = pair.split("=", 2);
            if (parts.length == 2 && parts[0].equals(key)) return URLDecoder.decode(parts[1], StandardCharsets.UTF_8);
        }
        return "";
    }

    private static byte[] readBytes(HttpExchange exchange, int limit) throws IOException, InvalidQuizInputException {
        byte[] value = exchange.getRequestBody().readNBytes(limit + 1);
        if (value.length > limit) throw new InvalidQuizInputException("The upload or text exceeds the size limit.");
        return value;
    }

    private static String readText(HttpExchange exchange, int limit) throws IOException, InvalidQuizInputException {
        return new String(readBytes(exchange, limit), StandardCharsets.UTF_8);
    }

    private static void json(HttpExchange exchange, String body) throws IOException {
        send(exchange, 200, "application/json", body);
    }

    private static void error(HttpExchange exchange, int status, String message) throws IOException {
        send(exchange, status, "application/json", "{\"error\":" + quote(message) + "}");
    }

    private static void send(HttpExchange exchange, int status, String type, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", type + "; charset=UTF-8");
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        if (exchange.getRequestURI().getPath().startsWith("/api/")) {
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
        }
        exchange.sendResponseHeaders(status, bytes.length);
        try (exchange) {
            exchange.getResponseBody().write(bytes);
        }
    }
}
