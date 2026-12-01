package fop;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class WebServer {
    private static QuizManager manager = new QuizManager();
    private static FileManager fileManager = new FileManager();
    private static AIHelper aiHelper = new AIHelper();

    public static void main(String[] args) throws Exception {
        fileManager.loadAllData(manager);
        HttpServer server = HttpServer.create(new InetSocketAddress(8080), 0);

        // 1. Serve website files (index.html, style.css, app.js) from frontend/
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            if (path.equals("/")) path = "/index.html";
            File file = new File("frontend" + path);
            if (file.exists() && !file.isDirectory()) {
                String type = path.endsWith(".css") ? "text/css"
                            : path.endsWith(".js")  ? "application/javascript"
                            : "text/html";
                byte[] bytes = Files.readAllBytes(file.toPath());
                exchange.getResponseHeaders().set("Content-Type", type + "; charset=UTF-8");
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            } else {
                sendText(exchange, 404, "Not Found");
            }
            exchange.close();
        });

        // 2. Sign Up endpoint
        server.createContext("/api/signup", exchange -> {
            String q = exchange.getRequestURI().getQuery();
            try {
                User u = manager.signUp(getParam(q, "id"), getParam(q, "name"), getParam(q, "pw"));
                fileManager.saveUsers(manager);
                sendText(exchange, 200, "OK|" + u.getUserId() + "|" + u.getName());
            } catch (InvalidQuizInputException e) {
                sendText(exchange, 400, "ERROR|" + e.getMessage());
            }
        });

        // 3. Login endpoint
        server.createContext("/api/login", exchange -> {
            String q = exchange.getRequestURI().getQuery();
            try {
                User u = manager.login(getParam(q, "id"), getParam(q, "pw"));
                sendText(exchange, 200, "OK|" + u.getUserId() + "|" + u.getName());
            } catch (InvalidQuizInputException e) {
                sendText(exchange, 400, "ERROR|" + e.getMessage());
            }
        });

        // 4. Generate MCQ + Fill-in-the-Blank Questions from Slide Notes (POST)
        server.createContext("/api/generate-slides", exchange -> {
            String query = exchange.getRequestURI().getQuery();
            String topic = getParam(query, "topic");
            String countStr = getParam(query, "count");
            String slideText = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            try {
                int numQuestions = countStr.isEmpty() ? 5 : Integer.parseInt(countStr);
                int added = manager.generateQuestionsFromSlides(topic, slideText, numQuestions, aiHelper);
                fileManager.saveQuestions(manager);
                sendText(exchange, 200, "OK|Generated " + added + " questions for '" + topic + "'!");
            } catch (NumberFormatException e) {
                sendText(exchange, 400, "ERROR|Please enter a valid number of questions.");
            } catch (AIServiceException e) {
                sendText(exchange, 503, "FALLBACK|" + e.getMessage());
            } catch (InvalidQuizInputException e) {
                sendText(exchange, 400, "ERROR|" + e.getMessage());
            }
        });

        // 5. Get Questions (filtered by topic or all)
        server.createContext("/api/questions", exchange -> {
            String topic = getParam(exchange.getRequestURI().getQuery(), "topic");
            StringBuilder sb = new StringBuilder();
            if (topic.isEmpty()) {
                for (int i = 0; i < manager.getQuestionCount(); i++) {
                    sb.append(manager.getQuestions()[i].toFileString()).append("\n");
                }
            } else {
                Question[] list = manager.getQuestionsByTopic(topic);
                for (int i = 0; i < list.length; i++) {
                    sb.append(list[i].toFileString()).append("\n");
                }
            }
            sendText(exchange, 200, sb.toString());
        });

        // 6. Save Quiz Attempt Score
        server.createContext("/api/submit", exchange -> {
            String q = exchange.getRequestURI().getQuery();
            try {
                QuizAttempt a = new QuizAttempt(
                    manager.generateNextAttemptId(),
                    getParam(q, "userId"),
                    getParam(q, "topic"),
                    Integer.parseInt(getParam(q, "score")),
                    Integer.parseInt(getParam(q, "total"))
                );
                manager.addAttempt(a);
                fileManager.saveAttempts(manager);
                sendText(exchange, 200, "Saved attempt " + a.getAttemptId());
            } catch (Exception e) {
                sendText(exchange, 400, "ERROR|" + e.getMessage());
            }
        });

        // 7. Ask Gemini AI Tutor to Explain Wrong Answer
        server.createContext("/api/ai", exchange -> {
            String prompt = getParam(exchange.getRequestURI().getQuery(), "prompt");
            try {
                sendText(exchange, 200, aiHelper.ask(prompt));
            } catch (AIServiceException e) {
                sendText(exchange, 503, "FALLBACK: " + e.getMessage());
            }
        });

        // 8. Delete Question
        server.createContext("/api/delete", exchange -> {
            String id = getParam(exchange.getRequestURI().getQuery(), "id");
            try {
                manager.deleteQuestion(id);
                fileManager.saveQuestions(manager);
                sendText(exchange, 200, "Deleted " + id);
            } catch (InvalidQuizInputException e) {
                sendText(exchange, 400, "ERROR|" + e.getMessage());
            }
        });

        // 9. Export Study Report (.txt)
        server.createContext("/api/report", exchange -> {
            String userId = getParam(exchange.getRequestURI().getQuery(), "userId");
            try {
                String path = fileManager.exportStudyReport(manager, userId);
                sendText(exchange, 200, "Report saved to " + path);
            } catch (IOException e) {
                sendText(exchange, 500, "ERROR|" + e.getMessage());
            }
        });

        server.start();
        System.out.println("Server running! Open http://localhost:8080 in your browser.");
    }

    private static String getParam(String query, String key) {
        if (query == null) return "";
        String[] pairs = query.split("&");
        for (int i = 0; i < pairs.length; i++) {
            String[] kv = pairs[i].split("=", 2);
            if (kv.length == 2 && kv[0].equals(key)) {
                return URLDecoder.decode(kv[1], StandardCharsets.UTF_8);
            }
        }
        return "";
    }

    private static void sendText(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "text/plain; charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }
}