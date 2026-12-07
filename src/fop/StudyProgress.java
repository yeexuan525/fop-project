package fop;

import java.util.Arrays;
import java.util.Comparator;
import static fop.AIHelper.quote;

/** Summarizes a learner's saved attempts into heatmap and history JSON. */
final class StudyProgress {
    private static final class Topic {
        /** Accumulates earned marks and attempts for one topic. */
        final String name;
        long earned;
        long possible;
        int attempts;
        Topic(String name) { this.name = name; }
        int percent() { return (int) Math.round(100.0 * earned / possible); }
    }

    /** Calculates per-topic accuracy, recommendations, and recent attempts. */
    static String forUser(QuizManager manager, String userId) {
        QuizAttempt[] attempts = manager.getAttempts();
        Topic[] topics = new Topic[manager.getAttemptCount()];
        int topicCount = 0;
        int attemptCount = 0;
        int perfectCount = 0;
        long marks = 0;
        long possible = 0;
        long answeredCount = 0;
        StringBuilder history = new StringBuilder("[");
        for (int i = manager.getAttemptCount() - 1; i >= 0; i--) {
            QuizAttempt attempt = attempts[i];
            if (!attempt.getUserId().equalsIgnoreCase(userId) || attempt.getTotalQuestions() <= 0
                    || attempt.getScore() < 0 || attempt.getScore() > attempt.getTotalQuestions()) continue;
            Topic topic = null;
            for (int j = 0; j < topicCount; j++) {
                if (topics[j].name.equalsIgnoreCase(attempt.getTopic())) {
                    topic = topics[j];
                    break;
                }
            }
            if (topic == null) {
                topic = new Topic(attempt.getTopic());
                topics[topicCount++] = topic;
            }
            topic.earned += attempt.getScore();
            topic.possible += attempt.getTotalQuestions();
            topic.attempts++;
            marks += attempt.getScore();
            possible += attempt.getTotalQuestions();
            answeredCount += attempt.getTotalQuestions();
            if (attempt.getScore() == attempt.getTotalQuestions()) perfectCount++;
            if (attemptCount++ > 0) history.append(',');
            history.append(attemptJson(attempt));
        }
        Arrays.sort(topics, 0, topicCount, Comparator.comparingInt(Topic::percent)
                .thenComparing(topic -> topic.name, String.CASE_INSENSITIVE_ORDER));
        StringBuilder heatmap = new StringBuilder("[");
        for (int i = 0; i < topicCount; i++) {
            if (i > 0) heatmap.append(',');
            Topic topic = topics[i];
            int percent = topic.percent();
            String action;
            if (percent < 60) action = "Revisit the material, review missed answers, then retry this topic.";
            else if (percent < 80) action = "Review your mistakes and do another short practice round.";
            else action = "Keep this topic fresh with a short recall session before your exam.";
            heatmap.append("{\"name\":").append(quote(topic.name)).append(",\"percent\":").append(percent)
                    .append(",\"attempts\":").append(topic.attempts).append(",\"recommendation\":").append(quote(action)).append('}');
        }
        return "{\"attemptCount\":" + attemptCount + ",\"perfectCount\":" + perfectCount
                + ",\"answeredCount\":" + answeredCount + ",\"accuracy\":"
                + (possible == 0 ? "null" : Math.round(100.0 * marks / possible))
                + ",\"topics\":" + heatmap.append(']') + ",\"history\":" + history.append(']') + "}";
    }

    static String attemptJson(QuizAttempt attempt) {
        StringBuilder mistakes = new StringBuilder("[");
        for (QuizAttempt.Mistake mistake : attempt.getMistakes()) {
            if (mistakes.length() > 1) mistakes.append(',');
            mistakes.append("{\"prompt\":").append(quote(mistake.prompt())).append(",\"answer\":")
                    .append(quote(mistake.answer())).append(",\"expected\":").append(quote(mistake.expected())).append('}');
        }
        StringBuilder reviews = new StringBuilder("[");
        for (QuizAttempt.Review review : attempt.getReviews()) {
            if (reviews.length() > 1) reviews.append(',');
            reviews.append("{\"prompt\":").append(quote(review.prompt())).append(",\"answer\":")
                    .append(quote(review.answer())).append(",\"expected\":").append(quote(review.expected()))
                    .append(",\"correct\":").append(review.correct()).append('}');
        }
        return "{\"id\":" + quote(attempt.getAttemptId()) + ",\"topic\":" + quote(attempt.getTopic())
                + ",\"score\":" + attempt.getScore() + ",\"total\":" + attempt.getTotalQuestions()
                + ",\"completedAt\":" + attempt.getCompletedAt()
                + ",\"mistakes\":" + mistakes.append(']') + ",\"reviews\":" + reviews.append(']') + "}";
    }
}
