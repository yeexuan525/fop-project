package fop;

/** Represents a fill-in-the-blank question with a typed answer. */
public class FillBlankQuestion extends Question {

    public FillBlankQuestion(String questionId, String topic, String prompt, String correctAnswer) {
        super(questionId, topic, prompt, correctAnswer);
    }

    @Override
    /** Returns the two-mark value assigned to typed-answer questions. */
    public int getPoints() {
        return 2; // Worth 2 marks since the user types the answer without choices
    }

    @Override
    public String displayQuestion() {
        return "[" + getTopic() + " - Fill in the Blank] " + getPrompt() + "\n"
             + "(Type your answer in the input box)";
    }

    @Override
    /** Serializes this question using the question-bank text-file format. */
    public String toFileString() {
        return "FILL|" + getQuestionId() + "|" + getTopic() + "|"
             + getPrompt() + "|" + getCorrectAnswer();
    }
}
