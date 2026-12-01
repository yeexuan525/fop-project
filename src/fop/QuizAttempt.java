package fop;

public class QuizAttempt {
    public record Mistake(String prompt, String answer, String expected) {}

    private final Mistake[] mistakes;
    private String attemptId;
    private String userId;
    private String topic;
    private int score;
    private int totalQuestions;

    public QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions) {
        this(attemptId, userId, topic, score, totalQuestions, new Mistake[0]);
    }

    public QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions, Mistake[] mistakes) {
        this.mistakes = mistakes;
        this.attemptId = attemptId;
        this.userId = userId;
        this.topic = topic;
        this.score = score;
        this.totalQuestions = totalQuestions;
    }

    public String getAttemptId() { return attemptId; }
    public String getUserId() { return userId; }
    public String getTopic() { return topic; }
    public int getScore() { return score; }
    public int getTotalQuestions() { return totalQuestions; }

    public Mistake[] getMistakes() { return mistakes; }

    static QuizAttempt fromFile(String line) {
        String[] parts = line.split("\\|", -1);
        Mistake[] mistakes = new Mistake[(parts.length - 5) / 3];
        for (int i = 0; i < mistakes.length; i++) {
            int field = 5 + i * 3;
            mistakes[i] = new Mistake(decode(parts[field]), decode(parts[field + 1]), decode(parts[field + 2]));
        }
        return new QuizAttempt(parts[0], parts[1], parts[2], Integer.parseInt(parts[3]), Integer.parseInt(parts[4]), mistakes);
    }

    private static String decode(String value) {
        return new String(java.util.Base64.getDecoder().decode(value), java.nio.charset.StandardCharsets.UTF_8);
    }

    private static String encode(String value) {
        return java.util.Base64.getEncoder().encodeToString(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    public String toFileString() {
        StringBuilder line = new StringBuilder(attemptId + "|" + userId + "|" + topic + "|" + score + "|" + totalQuestions);
        for (Mistake mistake : mistakes) {
            line.append('|').append(encode(mistake.prompt())).append('|').append(encode(mistake.answer()))
                    .append('|').append(encode(mistake.expected()));
        }
        return line.toString();
    }
}
