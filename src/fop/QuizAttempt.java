package fop;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

/** Stores a completed attempt and answer-by-answer review data. */
public class QuizAttempt {
    /** Stores one missed question and the learner's submitted and expected answers. */
    public record Mistake(String prompt, String answer, String expected) {}
    public record Review(String prompt, String answer, String expected, boolean correct) {}

    private final Mistake[] mistakes;
    private final Review[] reviews;
    private String attemptId;
    private String userId;
    private String topic;
    private int score;
    private int totalQuestions;
    private final long completedAt;

    public QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions) {
        this(attemptId, userId, topic, score, totalQuestions, new Mistake[0], new Review[0], System.currentTimeMillis());
    }

    public QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions, Mistake[] mistakes) {
        this(attemptId, userId, topic, score, totalQuestions, mistakes, reviewsFromMistakes(mistakes), System.currentTimeMillis());
    }

    public QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions,
            Mistake[] mistakes, Review[] reviews) {
        this(attemptId, userId, topic, score, totalQuestions, mistakes, reviews, System.currentTimeMillis());
    }

    private QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions,
            Mistake[] mistakes, Review[] reviews, long completedAt) {
        this.mistakes = mistakes == null ? new Mistake[0] : mistakes;
        this.reviews = reviews == null ? new Review[0] : reviews;
        this.attemptId = attemptId;
        this.userId = userId;
        this.topic = topic;
        this.score = score;
        this.totalQuestions = totalQuestions;
        this.completedAt = completedAt;
    }

    public String getAttemptId() { return attemptId; }
    public String getUserId() { return userId; }
    public String getTopic() { return topic; }
    public int getScore() { return score; }
    public int getTotalQuestions() { return totalQuestions; }
    public long getCompletedAt() { return completedAt; }
    public Mistake[] getMistakes() { return mistakes; }
    public Review[] getReviews() { return reviews; }
    public void setTopic(String topic) { this.topic = topic; }

    /** Restores an attempt from its backward-compatible pipe-delimited record. */
    static QuizAttempt fromFile(String line) {
        String[] parts = line.split("\\|", -1);
        int reviewMarker = -1;
        for (int i = 5; i < parts.length; i++) {
            if (parts[i].equals("R")) { reviewMarker = i; break; }
        }
        int completionMarker = -1;
        if (reviewMarker >= 0) {
            for (int i = reviewMarker + 1; i < parts.length; i++) {
                if (parts[i].equals("C")) { completionMarker = i; break; }
            }
        }
        int mistakeEnd = reviewMarker >= 0 ? reviewMarker : parts.length;
        int mistakeCount = Math.max(0, (mistakeEnd - 5) / 3);
        Mistake[] mistakes = new Mistake[mistakeCount];
        for (int i = 0; i < mistakeCount; i++) {
            int field = 5 + i * 3;
            mistakes[i] = new Mistake(decode(parts[field]), decode(parts[field + 1]), decode(parts[field + 2]));
        }
        Review[] reviews = reviewMarker < 0 ? reviewsFromMistakes(mistakes)
                : readReviews(parts, reviewMarker + 1, completionMarker < 0 ? parts.length : completionMarker);
        long completedAt = 0;
        if (completionMarker >= 0 && completionMarker + 1 < parts.length) {
            try { completedAt = Long.parseLong(parts[completionMarker + 1]); }
            catch (NumberFormatException ignored) { completedAt = 0; }
        }
        return new QuizAttempt(parts[0], parts[1], decodeTopic(parts[2]), Integer.parseInt(parts[3]),
                Integer.parseInt(parts[4]), mistakes, reviews, completedAt);
    }

    /**
     * Topics used to be written as Base64, then switched to plain text. Files written by
     * either version must still load, so decode only when the field really is Base64.
     */
    private static String decodeTopic(String value) {
        if (value.isEmpty()) return value;
        if (!value.matches("[A-Za-z0-9+/]+={0,2}")) return value;
        try {
            String decoded = decode(value);
            return decoded.isBlank() ? value : decoded;
        } catch (IllegalArgumentException e) {
            return value;
        }
    }

    private static Review[] readReviews(String[] parts, int start, int end) {
        if ((end - start) % 4 != 0) return new Review[0];
        Review[] reviews = new Review[(end - start) / 4];
        for (int i = 0; i < reviews.length; i++) {
            int field = start + i * 4;
            reviews[i] = new Review(decode(parts[field]), decode(parts[field + 1]), decode(parts[field + 2]),
                    Boolean.parseBoolean(parts[field + 3]));
        }
        return reviews;
    }

    private static Review[] reviewsFromMistakes(Mistake[] mistakes) {
        if (mistakes == null) return new Review[0];
        Review[] reviews = new Review[mistakes.length];
        for (int i = 0; i < mistakes.length; i++) {
            Mistake mistake = mistakes[i];
            reviews[i] = new Review(mistake.prompt(), mistake.answer(), mistake.expected(), false);
        }
        return reviews;
    }

    private static String decode(String value) {
        return new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8);
    }

    private static String encode(String value) {
        return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    /** Keeps the original attempt fields and appends a review marker for backward compatibility. */
    public String toFileString() {
        StringBuilder line = new StringBuilder(attemptId + "|" + userId + "|" + topic + "|" + score + "|" + totalQuestions);
        for (Mistake mistake : mistakes) {
            line.append('|').append(encode(mistake.prompt())).append('|').append(encode(mistake.answer()))
                    .append('|').append(encode(mistake.expected()));
        }
        line.append("|R");
        for (Review review : reviews) {
            line.append('|').append(encode(review.prompt())).append('|').append(encode(review.answer()))
                    .append('|').append(encode(review.expected())).append('|').append(review.correct());
        }
        if (completedAt > 0) line.append("|C|").append(completedAt);
        return line.toString();
    }
}
