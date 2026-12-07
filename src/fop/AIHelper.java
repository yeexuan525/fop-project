package fop;

import java.io.BufferedReader;
import java.io.FileWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;

/** Routes study prompts to the selected AI provider and logs every successful reply. */
public class AIHelper {
    private static final Path CONFIG = Path.of("config.txt");
    private static final String ILMU_URL = "https://api.ilmu.ai/v1/chat/completions";
    private static final String GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/";
    private final String requestProvider;
    private final String requestKey;

    public AIHelper() { this(null, null); }

    private AIHelper(String requestProvider, String requestKey) {
        this.requestProvider = requestProvider;
        this.requestKey = requestKey;
    }

    /** Creates a request-scoped helper; credentials are held only for this request and never persisted. */
    public AIHelper forRequest(String provider, String key) throws AIServiceException {
        String safeKey = clean(key);
        if (safeKey.isBlank()) return this;
        String safeProvider = clean(provider).toUpperCase(java.util.Locale.ROOT);
        if (!safeProvider.equals("ILMU") && !safeProvider.equals("GEMINI")) {
            throw new AIServiceException("Choose ILMU or Gemini for your personal API key.");
        }
        if (safeKey.length() > 512 || safeKey.matches("(?s).*\\p{Cntrl}.*")) {
            throw new AIServiceException("That API key format is not valid. Check the pasted value.");
        }
        return new AIHelper(safeProvider, safeKey);
    }

    private static final class ProviderConfig {
        final String provider;
        final String key;
        final String model;
        ProviderConfig(String provider, String key, String model) {
            this.provider = provider;
            this.key = key;
            this.model = model;
        }
    }

    /** Sends a text-only prompt through the configured provider. */
    public String ask(String prompt) throws AIServiceException {
        return ask(prompt, null, "application/pdf");
    }

    /** Sends a PDF attachment using the same request path as other AI calls. */
    public String ask(String prompt, byte[] pdf) throws AIServiceException {
        return ask(prompt, pdf, "application/pdf");
    }

    /** Sends a prompt and optional image or PDF attachment through the selected provider. */
    public String ask(String prompt, byte[] attachment, String mimeType) throws AIServiceException {
        if (prompt == null || prompt.isBlank()) throw new AIServiceException("Enter a question or learning prompt first.");
        try {
            ProviderConfig config = requestConfiguration();
            if (config.key.isBlank() || isPlaceholder(config.key)) {
                throw new AIServiceException(config.provider + " AI is offline. Add its API key to config.txt or set the matching environment variable.");
            }
            if (!config.model.matches("[a-zA-Z0-9._-]+")) {
                throw new AIServiceException("The " + config.provider + " model name in config.txt is invalid.");
            }
            if (attachment != null && !config.provider.equals("GEMINI")) {
                throw new AIServiceException("ILMU accepts text prompts. To generate from a PDF or image, set AI_PROVIDER=GEMINI and configure GEMINI_API_KEY.");
            }

            String response;
            if (config.provider.equals("GEMINI")) {
                response = requestGemini(prompt, attachment, mimeType, config);
            } else {
                response = requestIlmu(prompt, config);
            }
            String reply = parseReply(response, config.provider);
            if (reply.isBlank()) throw new AIServiceException(config.provider + " returned no answer. Try different material.");
            logReply(prompt, reply);
            return reply;
        } catch (IOException | IllegalArgumentException e) {
            throw new AIServiceException("Could not reach the selected AI provider or read its configuration. Check the server setup.");
        }
    }

    /** Summarizes saved material with Gemini without changing tutor settings or logging file contents. */
    public String summarizeForVideo(String prompt, byte[] attachment, String mimeType) throws AIServiceException {
        if (prompt == null || prompt.isBlank()) throw new AIServiceException("Add study material to summarize first.");
        try {
            ProviderConfig config = requestKey == null ? readGeminiConfiguration() : requestConfiguration();
            if (config.key.isBlank() || isPlaceholder(config.key)) {
                throw new AIServiceException("Gemini video summaries are not configured. Add GEMINI_API_KEY to config.txt.");
            }
            if (!config.model.matches("[a-zA-Z0-9._-]+")) {
                throw new AIServiceException("The Gemini model name in config.txt is invalid.");
            }
            String response = config.provider.equals("GEMINI")
                    ? requestGemini(prompt, attachment, mimeType, config) : requestIlmu(prompt, config);
            String reply = parseReply(response, config.provider).strip();
            if (reply.isBlank()) throw new AIServiceException("Gemini returned no study summary. Try refreshing.");
            return reply;
        } catch (IOException | IllegalArgumentException e) {
            throw new AIServiceException("Could not reach Gemini or read its configuration. Check the server setup.");
        }
    }

    /** Uses an optional user credential for this request, or the server's configured provider. */
    private ProviderConfig requestConfiguration() throws IOException, AIServiceException {
        ProviderConfig configured = readConfiguration();
        if (requestKey == null || requestKey.isBlank()) return configured;
        String model = configured.provider.equals(requestProvider) ? configured.model
                : requestProvider.equals("GEMINI") ? "gemini-3.5-flash-lite" : "ilmu-glm-5.3-flash";
        return new ProviderConfig(requestProvider, requestKey, model);
    }

    /** Reads Gemini credentials separately so video summaries never switch the tutor provider. */
    private ProviderConfig readGeminiConfiguration() throws IOException {
        String key = clean(System.getenv("GEMINI_API_KEY"));
        String model = clean(System.getenv("GEMINI_MODEL"));
        if (Files.exists(CONFIG)) {
            for (String line : Files.readAllLines(CONFIG, StandardCharsets.UTF_8)) {
                if (line.startsWith("GEMINI_API_KEY=") && key.isBlank()) key = line.substring(15).trim();
                else if (line.startsWith("API_KEY=") && key.isBlank()) key = line.substring(8).trim();
                else if (line.startsWith("GEMINI_MODEL=") && model.isBlank()) model = line.substring(13).trim();
            }
        }
        if (model.isBlank()) model = "gemini-3.5-flash-lite";
        return new ProviderConfig("GEMINI", key, model);
    }

    /** Reads both providers' credentials without embedding or printing secret values. */
    private ProviderConfig readConfiguration() throws IOException, AIServiceException {
        String provider = clean(System.getenv("AI_PROVIDER"));
        String ilmuKey = clean(System.getenv("ILMU_API_KEY"));
        String geminiKey = clean(System.getenv("GEMINI_API_KEY"));
        String model = clean(System.getenv("MODEL"));
        String ilmuModel = clean(System.getenv("ILMU_MODEL"));
        String geminiModel = clean(System.getenv("GEMINI_MODEL"));
        if (Files.exists(CONFIG)) {
            for (String line : Files.readAllLines(CONFIG, StandardCharsets.UTF_8)) {
                if (line.startsWith("AI_PROVIDER=") && provider.isBlank()) provider = line.substring(12).trim();
                else if (line.startsWith("ILMU_API_KEY=") && ilmuKey.isBlank()) ilmuKey = line.substring(13).trim();
                else if (line.startsWith("GEMINI_API_KEY=") && geminiKey.isBlank()) geminiKey = line.substring(15).trim();
                else if (line.startsWith("API_KEY=") && geminiKey.isBlank()) geminiKey = line.substring(8).trim();
                else if (line.startsWith("MODEL=") && model.isBlank()) model = line.substring(6).trim();
                else if (line.startsWith("ILMU_MODEL=") && ilmuModel.isBlank()) ilmuModel = line.substring(11).trim();
                else if (line.startsWith("GEMINI_MODEL=") && geminiModel.isBlank()) geminiModel = line.substring(13).trim();
                else if (line.startsWith("API_URL=")) {
                    throw new AIServiceException("AI endpoints are fixed by the selected provider. Remove API_URL from config.txt.");
                }
            }
        }

        if (!provider.isBlank()) provider = provider.toUpperCase(java.util.Locale.ROOT);
        else if (!ilmuKey.isBlank() && !isPlaceholder(ilmuKey)) provider = "ILMU";
        else if (!geminiKey.isBlank() && !isPlaceholder(geminiKey)) provider = "GEMINI";
        else if (model.toLowerCase(java.util.Locale.ROOT).startsWith("gemini")) provider = "GEMINI";
        else provider = "ILMU";

        if (!provider.equals("ILMU") && !provider.equals("GEMINI")) {
            throw new AIServiceException("AI_PROVIDER must be ILMU or GEMINI.");
        }
        String key = provider.equals("GEMINI") ? geminiKey : ilmuKey;
        String selectedModel = provider.equals("GEMINI") ? geminiModel : ilmuModel;
        if (selectedModel.isBlank()) selectedModel = model;
        if (selectedModel.isBlank()) selectedModel = provider.equals("GEMINI") ? "gemini-3.5-flash-lite" : "ilmu-glm-5.3-flash";
        return new ProviderConfig(provider, key, selectedModel);
    }

    /** Builds the OpenAI-compatible ILMU request and posts it with safe retry handling. */
    private String requestIlmu(String prompt, ProviderConfig config) throws IOException, AIServiceException {
        String body = "{\"model\":" + quote(config.model)
                + ",\"messages\":[{\"role\":\"user\",\"content\":" + quote(prompt) + "}]}";
        return post(new URL(ILMU_URL), body, "Authorization", "Bearer " + config.key, config.provider);
    }

    /** Builds Gemini's text and optional inline attachment request. */
    private String requestGemini(String prompt, byte[] attachment, String mimeType, ProviderConfig config)
            throws IOException, AIServiceException {
        String attachmentPart = "";
        if (attachment != null) {
            if (!("application/pdf".equals(mimeType) || "image/png".equals(mimeType)
                    || "image/jpeg".equals(mimeType) || "image/webp".equals(mimeType))) {
                throw new AIServiceException("Gemini accepts PDF, PNG, JPG and WebP learning materials.");
            }
            attachmentPart = ",{\"inline_data\":{\"mime_type\":" + quote(mimeType)
                    + ",\"data\":" + quote(Base64.getEncoder().encodeToString(attachment)) + "}}";
        }
        String body = "{\"contents\":[{\"parts\":[{\"text\":" + quote(prompt) + "}" + attachmentPart + "]}]}";
        URL endpoint = new URL(GEMINI_URL + config.model + ":generateContent");
        return post(endpoint, body, "x-goog-api-key", config.key, config.provider);
    }

    /** Posts JSON and retries temporary gateway/service errors up to two times. */
    private String post(URL endpoint, String body, String keyHeader, String key, String provider)
            throws IOException, AIServiceException {
        for (int attempt = 0; attempt < 3; attempt++) {
            HttpURLConnection connection = (HttpURLConnection) endpoint.openConnection();
            try {
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(60000);
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                connection.setRequestProperty(keyHeader, key);
                connection.setDoOutput(true);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body.getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                if (isTemporary(status)) {
                    if (attempt == 2) {
                        throw new AIServiceException(provider + " is temporarily unavailable (HTTP " + status
                                + "). I retried automatically; please wait and try again.");
                    }
                    connection.disconnect();
                    pauseBeforeRetry(attempt, provider);
                    continue;
                }
                if (status != HttpURLConnection.HTTP_OK) {
                    String advice = status == 401 || status == 403 ? "Check the API key and its permissions."
                            : status == 429 ? "The request quota or rate limit was reached; wait and try again."
                            : "Check the configured model and request.";
                    throw new AIServiceException(provider + " returned HTTP " + status + ". " + advice);
                }
                StringBuilder response = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                        connection.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) response.append(line);
                }
                return response.toString();
            } finally {
                connection.disconnect();
            }
        }
        throw new AIServiceException(provider + " did not return a response. Please try again.");
    }

    private static boolean isTemporary(int status) {
        return status == HttpURLConnection.HTTP_UNAVAILABLE || status == 502 || status == 504;
    }

    private static void pauseBeforeRetry(int attempt, String provider) throws AIServiceException {
        try { Thread.sleep(1000L << attempt); }
        catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AIServiceException(provider + " retry was interrupted. Please try again.");
        }
    }

    /** Extracts provider response text using String operations, without a JSON dependency. */
    private String parseReply(String json, String provider) throws AIServiceException {
        if (provider.equals("ILMU")) {
            int field = json.indexOf("\"content\"");
            if (field < 0) field = json.indexOf("\"text\"");
            if (field < 0) throw new AIServiceException("ILMU response did not include answer text.");
            return readJsonString(json, field);
        }
        StringBuilder answer = new StringBuilder();
        int cursor = 0;
        while (true) {
            int field = json.indexOf("\"text\"", cursor);
            if (field < 0) break;
            int partStart = json.lastIndexOf('{', field);
            int partEnd = json.indexOf('}', field);
            int thought = partStart < 0 ? -1 : json.indexOf("\"thought\"", partStart);
            int thoughtColon = thought < 0 ? -1 : json.indexOf(':', thought);
            int thoughtValue = thoughtColon < 0 ? -1 : thoughtColon + 1;
            while (thoughtValue >= 0 && thoughtValue < json.length() && Character.isWhitespace(json.charAt(thoughtValue))) thoughtValue++;
            boolean isThought = thought >= 0 && thought < partEnd && thoughtValue >= 0
                    && thoughtValue + 4 <= json.length() && thoughtValue + 4 <= partEnd
                    && json.startsWith("true", thoughtValue);
            if (!isThought) {
                if (answer.length() > 0) answer.append('\n');
                answer.append(readJsonString(json, field));
            }
            int end = json.indexOf('}', field);
            cursor = end < 0 ? field + 6 : end + 1;
        }
        if (answer.length() == 0) throw new AIServiceException("Gemini response did not include answer text.");
        return answer.toString();
    }

    /** Reads one escaped JSON string value starting at its quoted property name. */
    private String readJsonString(String json, int field) throws AIServiceException {
        int colon = json.indexOf(':', field);
        int start = colon < 0 ? -1 : json.indexOf('"', colon + 1);
        if (start < 0) throw new AIServiceException("The AI provider returned malformed answer JSON.");
        StringBuilder result = new StringBuilder();
        for (int i = start + 1; i < json.length(); i++) {
            char current = json.charAt(i);
            if (current == '"') return result.toString();
            if (current != '\\') { result.append(current); continue; }
            if (++i >= json.length()) break;
            char escaped = json.charAt(i);
            if (escaped == 'u') {
                if (i + 4 >= json.length()) break;
                try {
                    result.append((char) Integer.parseInt(json.substring(i + 1, i + 5), 16));
                    i += 4;
                } catch (NumberFormatException e) {
                    throw new AIServiceException("The AI provider returned malformed answer JSON.");
                }
            } else {
                result.append(switch (escaped) {
                    case 'n' -> '\n'; case 'r' -> '\r'; case 't' -> '\t';
                    case 'b' -> '\b'; case 'f' -> '\f'; default -> escaped;
                });
            }
        }
        throw new AIServiceException("The AI provider returned incomplete answer JSON.");
    }

    /** Saves every successful reply that is displayed to a learner. */
    private void logReply(String prompt, String reply) {
        try (java.io.PrintWriter log = new java.io.PrintWriter(
                new FileWriter("ai_log.txt", StandardCharsets.UTF_8, true))) {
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

    private static boolean isPlaceholder(String key) {
        return key.startsWith("PASTE_YOUR_") && key.endsWith("_API_KEY_HERE");
    }

    private static String clean(String value) { return value == null ? "" : value.trim(); }
}
