package fop;

public class FillBlankQuestion extends Question {

    public FillBlankQuestion(String questionId, String topic, String prompt, String correctAnswer) {
        super(questionId, topic, prompt, correctAnswer);
    }

    @Override
    public int getPoints() {
        return 2; // Worth 2 marks since the user types the answer without choices
    }

    @Override
    public String displayQuestion() {
        return "[" + getTopic() + " - Fill in the Blank] " + getPrompt() + "\n"
             + "(Type your answer in the input box)";
    }

    @Override
    public String toFileString() {
        return "FILL|" + getQuestionId() + "|" + getTopic() + "|"
             + getPrompt() + "|" + getCorrectAnswer();
    }
}