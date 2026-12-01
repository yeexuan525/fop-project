package fop;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;

public class AIHelper {
    private String apiKey;
    private String model;

    private void loadConfig() throws AIServiceException {
        File configFile = new File("config.txt");
        if (!configFile.exists()) {
            throw new AIServiceException("AI Offline: config.txt not found.");
        }
        apiKey = "";
        model = "gemini-3.5-flash-lite";

        try (Scanner scanner = new Scanner(configFile)) {
            while (scanner.hasNextLine()) {
                String line = scanner.nextLine().trim();
                if (line.startsWith("API_KEY=")) {
                    apiKey = line.substring("API_KEY=".length()).trim();
                } else if (line.startsWith("MODEL=")) {
                    model = line.substring("MODEL=".length()).trim();
                }
            }
        } catch (IOException e) {
            throw new AIServiceException("AI Offline: Could not read config.txt.");
        }

        if (apiKey.isEmpty() || apiKey.equals("PASTE_YOUR_GEMINI_API_KEY_HERE")) {
            throw new AIServiceException("AI Offline: Valid Gemini API_KEY missing in config.txt.");
        }
    }

    public String ask(String prompt) throws AIServiceException {
        loadConfig();
        try {
            String endpoint = "[https://generativelanguage.googleapis.com/v1beta/models/](https://generativelanguage.googleapis.com/v1beta/models/)"
                    + model + ":generateContent?key=" + apiKey;
            URL url = new URL(endpoint);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(20000);
            conn.setDoOutput(true);

            String safePrompt = escapeJson(prompt);
            String jsonBody = "{\"contents\":[{\"parts\":[{\"text\":\"" + safePrompt + "\"}]}]}";

            try (OutputStream os = conn.getOutputStream()) {
                os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
            }

            int status = conn.getResponseCode();
            if (status != 200) {
                throw new AIServiceException("Gemini API returned HTTP status: " + status);
            }

            StringBuilder response = new StringBuilder();
            try (Scanner sc = new Scanner(conn.getInputStream(), StandardCharsets.UTF_8.name())) {
                while (sc.hasNextLine()) {
                    response.append(sc.nextLine());
                }
            }

            String reply = parseReplyFromJson(response.toString());
            logToFile(prompt, reply);
            return reply;

        } catch (AIServiceException e) {
            throw e;
        } catch (Exception e) {
            throw new AIServiceException("AI Service unavailable: " + e.getMessage());
        }
    }

    private String parseReplyFromJson(String json) throws AIServiceException {
        String marker = "\"text\":";
        int markerIndex = json.indexOf(marker);
        if (markerIndex == -1) {
            throw new AIServiceException("AI Response Error: 'text' field not found.");
        }
        int startQuote = json.indexOf("\"", markerIndex + marker.length());
        if (startQuote == -1) {
            throw new AIServiceException("AI Response Error: Malformed JSON.");
        }
        int contentStart = startQuote + 1;
        int endQuote = contentStart;
        while (endQuote < json.length()) {
            char c = json.charAt(endQuote);
            if (c == '"' && json.charAt(endQuote - 1) != '\\') break;
            endQuote++;
        }
        String rawText = json.substring(contentStart, endQuote);
        return rawText.replace("\\n", "\n").replace("\\r", "")
                      .replace("\\\"", "\"").replace("\\\\", "\\");
    }

    private String escapeJson(String text) {
        return text.replace("\\", "\\\\").replace("\"", "\\\"")
                   .replace("\n", "\\n").replace("\r", "");
    }

    private void logToFile(String prompt, String reply) {
        try (PrintWriter out = new PrintWriter(new FileWriter("ai_log.txt", true))) {
            out.println("=== GEMINI AI LOG ===");
            out.println("PROMPT: " + prompt);
            out.println("REPLY:\n" + reply);
            out.println("=====================\n");
        } catch (IOException ignored) {
        }
    }
}