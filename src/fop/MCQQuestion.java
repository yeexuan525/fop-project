package fop;

/** Represents a multiple-choice question with four answer options. */
public class MCQQuestion extends Question {
    private String[] options; // Plain array of 4 choices (A, B, C, D)

    public MCQQuestion(String questionId, String topic, String prompt,
                       String[] options, String correctAnswer) {
        super(questionId, topic, prompt, correctAnswer);
        this.options = options;
    }

    public String[] getOptions() { return options; }

    @Override
    /** Returns the one-mark value assigned to multiple-choice questions. */
    public int getPoints() {
        return 1;
    }

    @Override
    public String displayQuestion() {
        return "[" + getTopic() + " - MCQ] " + getPrompt() + "\n"
             + "A. " + options[0] + "\n"
             + "B. " + options[1] + "\n"
             + "C. " + options[2] + "\n"
             + "D. " + options[3];
    }

    @Override
    /** Serializes this question using the question-bank text-file format. */
    public String toFileString() {
        return "MCQ|" + getQuestionId() + "|" + getTopic() + "|" + getPrompt() + "|"
             + options[0] + "|" + options[1] + "|" + options[2] + "|" + options[3] + "|"
             + getCorrectAnswer();
    }
}
