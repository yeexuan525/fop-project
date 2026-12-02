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
import java.util.Base64;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class AIHelper {
    private static final Path CONFIG = Path.of("config.txt");
    private static final String JSON_STRING = "\"(?:[^\"\\\\]++|\\\\.)*+\"";
    private static final Pattern PART = Pattern.compile("\\{(?:[^{}\"]++|" + JSON_STRING + ")*+\\}", Pattern.DOTALL);
    private static final Pattern REPLY = Pattern.compile("\"text\"\\s*:\\s*(" + JSON_STRING + ")", Pattern.DOTALL);
    private static final Pattern THOUGHT = Pattern.compile("\"thought\"\\s*:\\s*true");
    private static final Pattern ESCAPE = Pattern.compile("\\\\(?:u([0-9a-fA-F]{4})|([\"\\\\/bfnrt]))");

    public String ask(String prompt) throws AIServiceException {
        return ask(prompt, null);
    }

    public String ask(String prompt, byte[] pdf) throws AIServiceException {
        return ask(prompt, pdf, "application/pdf");
    }

    public String ask(String prompt, byte[] attachment, String mimeType) throws AIServiceException {
        String key = System.getenv("GEMINI_API_KEY");
        String model = "gemini-3.5-flash-lite";
        try {
            if (Files.exists(CONFIG)) {
                for (String line : Files.readString(CONFIG).split("\\R")) {
                    if (line.startsWith("MODEL=")) model = line.substring(6).trim();
                    if ((key == null || key.isBlank()) && line.startsWith("API_KEY=")) {
                        key = line.substring(8).trim();
                    }
                }
            }
            if (key == null || key.isBlank() || key.equals("PASTE_YOUR_GEMINI_API_KEY_HERE")) {
                throw new AIServiceException("Gemini is offline. Set GEMINI_API_KEY or configure config.txt on the server.");
            }
            if (!model.matches("[a-zA-Z0-9._-]+")) {
                throw new AIServiceException("The Gemini model name in config.txt is invalid.");
            }
            String filePart = attachment == null ? "" : ",{\"inline_data\":{\"mime_type\":"
                    + quote(mimeType) + ",\"data\":\"" + Base64.getEncoder().encodeToString(attachment) + "\"}}";
            String body = "{\"contents\":[{\"parts\":[{\"text\":" + quote(prompt) + "}" + filePart + "]}]}";
            URL endpoint = new URL("https://generativelanguage.googleapis.com/v1beta/models/"
                    + model + ":generateContent");
            HttpURLConnection connection = null;
            int status = 0;
            for (int attempt = 0; attempt < 3; attempt++) {
                connection = (HttpURLConnection) endpoint.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(60000);
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                connection.setRequestProperty("x-goog-api-key", key);
                connection.setDoOutput(true);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                }
                status = connection.getResponseCode();
                if (status != HttpURLConnection.HTTP_UNAVAILABLE && status != 502 && status != 504) break;
                connection.disconnect();
                if (attempt < 2) {
                    try { Thread.sleep(1000L << attempt); }
                    catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw new AIServiceException("Gemini retry was interrupted. Please try again.");
                    }
                }
            }
            if (status == HttpURLConnection.HTTP_UNAVAILABLE || status == 502 || status == 504) {
                if (connection != null) connection.disconnect();
                throw new AIServiceException("Gemini is temporarily busy (HTTP " + status
                        + "). I retried automatically. Please wait a moment and try again.");
            }
            if (status != HttpURLConnection.HTTP_OK) {
                String detail = "";
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                        connection.getErrorStream(), java.nio.charset.StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) detail += line;
                } catch (IOException | NullPointerException ignored) { }
                connection.disconnect();
                String reason = status == 401 || status == 403
                        ? "Check that the API key is valid and has Gemini API access."
                        : status == 429 ? "Gemini request quota or rate limit reached; wait and try again."
                        : "Gemini rejected the request. Check the configured model and request.";
                throw new AIServiceException("Gemini returned HTTP " + status + ". " + reason
                        + (detail.isBlank() ? "" : " Details: " + detail));
            }
            StringBuilder response = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                    connection.getInputStream(), java.nio.charset.StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) response.append(line);
            } finally {
                connection.disconnect();
            }
            Matcher parts = PART.matcher(response.toString());
            StringBuilder text = new StringBuilder();
            while (parts.find()) {
                String part = parts.group();
                Matcher reply = REPLY.matcher(part);
                if (THOUGHT.matcher(part).find() || !reply.find()) continue;
                String value = reply.group(1);
                text.append(ESCAPE.matcher(value.substring(1, value.length() - 1))
                        .replaceAll(match -> Matcher.quoteReplacement(match.group(1) != null
                                ? String.valueOf((char) Integer.parseInt(match.group(1), 16))
                                : decodeEscape(match.group(2).charAt(0)))));
            }
            if (text.toString().isBlank()) throw new AIServiceException("Gemini returned no answer. Try different material.");
            String reply = text.toString();
            logReply(prompt, reply);
            return reply;
        } catch (IOException | IllegalArgumentException e) {
            throw new AIServiceException("Could not reach Gemini or read its configuration. Check the server setup.");
        }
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

    private static String decodeEscape(char escape) {
        return switch (escape) {
            case 'b' -> "\b";
            case 'f' -> "\f";
            case 'n' -> "\n";
            case 'r' -> "\r";
            case 't' -> "\t";
            default -> String.valueOf(escape);
        };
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
