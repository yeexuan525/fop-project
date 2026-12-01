package fop;

public class QuizAttempt {
    private String attemptId;
    private String userId;
    private String topic;
    private int score;
    private int totalQuestions;

    public QuizAttempt(String attemptId, String userId, String topic, int score, int totalQuestions) {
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

    public String toFileString() {
        return attemptId + "|" + userId + "|" + topic + "|" + score + "|" + totalQuestions;
    }
}