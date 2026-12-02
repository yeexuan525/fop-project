package fop;

/** Shared question data and answer checking for quiz question types. */
public abstract class Question {
    private String questionId;
    private String topic;
    private String prompt;
    private String correctAnswer;

    public Question(String questionId, String topic, String prompt, String correctAnswer) {
        this.questionId = questionId;
        this.topic = topic;
        this.prompt = prompt;
        this.correctAnswer = correctAnswer;
    }

    public String getQuestionId() { return questionId; }
    public String getTopic() { return topic; }
    public void setTopic(String topic) { this.topic = topic; }
    public String getPrompt() { return prompt; }
    public String getCorrectAnswer() { return correctAnswer; }

    // Works for both MCQ letters ("B") and typed words ("super")
    /** Compares a submitted answer with the stored answer without case sensitivity. */
    public boolean checkAnswer(String userAnswer) {
        if (userAnswer == null || userAnswer.trim().isEmpty()) {
            return false;
        }
        return correctAnswer.trim().equalsIgnoreCase(userAnswer.trim());
    }

    // Polymorphic methods overridden by MCQQuestion and FillBlankQuestion
    public abstract int getPoints();
    public abstract String displayQuestion();
    public abstract String toFileString();
}
