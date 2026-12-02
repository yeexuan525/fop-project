package fop;

import java.io.IOException;
import java.io.BufferedReader;
import java.io.FileWriter;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;

/** Sends study prompts to the configured AI service and records successful replies. */
public class AIHelper {
    private static final Path CONFIG = Path.of("config.txt");
    private static final String API_URL = "https://api.ilmu.ai/v1/chat/completions";
    /** Requests a text-only answer through the shared AI integration. */
    public String ask(String prompt) throws AIServiceException {
        String key = System.getenv("ILMU_API_KEY");
        String model = "ilmu-glm-5.3-flash";
        try {
            if (Files.exists(CONFIG)) {
                for (String line : Files.readString(CONFIG).split("\\R")) {
                    if (line.startsWith("MODEL=")) model = line.substring(6).trim();
                    if (line.startsWith("API_URL=")) {
                        throw new AIServiceException("API_URL is fixed to the ILMU endpoint. Remove the API_URL setting from config.txt.");
                    }
                    if ((key == null || key.isBlank()) && line.startsWith("ILMU_API_KEY=")) {
                        key = line.substring("ILMU_API_KEY=".length()).trim();
                    }
                }
            }
            if (key == null || key.isBlank() || key.equals("PASTE_YOUR_ILMU_API_KEY_HERE")) {
                throw new AIServiceException("ILMU AI is offline. Set ILMU_API_KEY or add ILMU_API_KEY to config.txt.");
            }
            if (!model.matches("[a-zA-Z0-9._-]+")) {
                throw new AIServiceException("The ILMU AI model name in config.txt is invalid.");
            }
            String body = "{\"model\":" + quote(model)
                    + ",\"messages\":[{\"role\":\"user\",\"content\":" + quote(prompt) + "}]}";
            URL endpoint = new URL(API_URL);
            HttpURLConnection connection = (HttpURLConnection) endpoint.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(60000);
            connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            connection.setRequestProperty("Authorization", "Bearer " + key);
            connection.setDoOutput(true);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                connection.disconnect();
                throw new AIServiceException("ILMU AI returned HTTP " + status
                        + ". Check the model, key permissions, or quota.");
            }
            StringBuilder response = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                    connection.getInputStream(), java.nio.charset.StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) response.append(line);
            } finally {
                connection.disconnect();
            }
            String reply = parseReply(response.toString());
            if (reply.isBlank()) throw new AIServiceException("ILMU AI returned no answer. Try different material.");
            logReply(prompt, reply);
            return reply;
        } catch (IOException | IllegalArgumentException e) {
            throw new AIServiceException("Could not reach ILMU AI or read its configuration. Check the server setup.");
        }
    }

    /** Reads the chat-completion content field from a JSON response using String operations. */
    private String parseReply(String json) throws AIServiceException {
        int field = json.indexOf("\"content\"");
        if (field < 0) field = json.indexOf("\"text\"");
        if (field < 0) throw new AIServiceException("ILMU response did not include answer text.");
        int colon = json.indexOf(':', field);
        int start = json.indexOf('"', colon + 1);
        if (colon < 0 || start < 0) throw new AIServiceException("ILMU returned malformed answer JSON.");
        StringBuilder result = new StringBuilder();
        for (int i = start + 1; i < json.length(); i++) {
            char current = json.charAt(i);
            if (current == '"') return result.toString();
            if (current != '\\') {
                result.append(current);
                continue;
            }
            if (++i >= json.length()) break;
            char escaped = json.charAt(i);
            if (escaped == 'u' && i + 4 < json.length()) {
                try {
                    result.append((char) Integer.parseInt(json.substring(i + 1, i + 5), 16));
                    i += 4;
                } catch (NumberFormatException e) {
                    throw new AIServiceException("ILMU returned malformed answer JSON.");
                }
            } else {
                result.append(switch (escaped) {
                    case 'n' -> '\n';
                    case 'r' -> '\r';
                    case 't' -> '\t';
                    case 'b' -> '\b';
                    case 'f' -> '\f';
                    default -> escaped;
                });
            }
        }
        throw new AIServiceException("ILMU returned incomplete answer JSON.");
    }

    private void logReply(String prompt, String reply) {
        try (java.io.PrintWriter log = new java.io.PrintWriter(
                new FileWriter("ai_log.txt", java.nio.charset.StandardCharsets.UTF_8, true))) {
            log.println("=== AI REPLY ===");
            log.println("PROMPT: " + prompt);
            log.println("REPLY:");
            log.println(reply);
            log.println();
        } catch (IOException e) {
            System.err.println("Could not write ai_log.txt: " + e.getMessage());
        }
    }

    static String quote(String value) {
        StringBuilder result = new StringBuilder("\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '\\' || c == '"') result.append('\\').append(c);
            else if (c < 32) result.append(String.format("\\u%04x", (int) c));
            else result.append(c);
        }
        return result.append('"').toString();
    }
}
