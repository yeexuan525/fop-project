package fop;

public class QuizManager {
    private User[] users = new User[10];
    private int userCount = 0;

    private Question[] questions = new Question[10];
    private int questionCount = 0;

    private QuizAttempt[] attempts = new QuizAttempt[10];
    private int attemptCount = 0;

    // ==================== AUTO-EXPAND PLAIN ARRAYS (NO LIMIT) ====================

    private void expandUsers() {
        User[] bigger = new User[users.length * 2];
        for (int i = 0; i < userCount; i++) {
            bigger[i] = users[i];
        }
        users = bigger;
    }

    private void expandQuestions() {
        Question[] bigger = new Question[questions.length * 2];
        for (int i = 0; i < questionCount; i++) {
            bigger[i] = questions[i];
        }
        questions = bigger;
    }

    private void expandAttempts() {
        QuizAttempt[] bigger = new QuizAttempt[attempts.length * 2];
        for (int i = 0; i < attemptCount; i++) {
            bigger[i] = attempts[i];
        }
        attempts = bigger;
    }

    // ==================== SIGN UP & LOGIN ====================

    public User signUp(String userId, String name, String password) throws InvalidQuizInputException {
        if (userId == null || userId.trim().isEmpty() ||
            name == null || name.trim().isEmpty() ||
            password == null || password.trim().isEmpty()) {
            throw new InvalidQuizInputException("All fields (User ID, Name, Password) are required.");
        }
        for (int i = 0; i < userCount; i++) {
            if (users[i].getUserId().equalsIgnoreCase(userId.trim())) {
                throw new InvalidQuizInputException("User ID '" + userId + "' is already taken.");
            }
        }
        if (userCount == users.length) {
            expandUsers();
        }
        User newUser = new User(userId.trim(), name.trim(), password.trim());
        users[userCount++] = newUser;
        return newUser;
    }

    public void addLoadedUser(User u) {
        if (userCount == users.length) {
            expandUsers();
        }
        users[userCount++] = u;
    }

    public User login(String userId, String password) throws InvalidQuizInputException {
        for (int i = 0; i < userCount; i++) {
            if (users[i].getUserId().equalsIgnoreCase(userId.trim())) {
                if (users[i].checkPassword(password)) {
                    return users[i];
                }
                throw new InvalidQuizInputException("Incorrect password.");
            }
        }
        throw new InvalidQuizInputException("User ID not found. Please Sign Up first.");
    }

    // ==================== QUESTION ARRAY OPERATIONS ====================

    public void addQuestion(Question q) {
        if (questionCount == questions.length) {
            expandQuestions();
        }
        questions[questionCount++] = q;
    }

    public Question[] getQuestionsByTopic(String topic) {
        int matchCount = 0;
        for (int i = 0; i < questionCount; i++) {
            if (questions[i].getTopic().equalsIgnoreCase(topic.trim())) {
                matchCount++;
            }
        }
        Question[] filtered = new Question[matchCount];
        int index = 0;
        for (int i = 0; i < questionCount; i++) {
            if (questions[i].getTopic().equalsIgnoreCase(topic.trim())) {
                filtered[index++] = questions[i];
            }
        }
        return filtered;
    }

    public void deleteQuestion(String questionId) throws InvalidQuizInputException {
        int foundIndex = -1;
        for (int i = 0; i < questionCount; i++) {
            if (questions[i].getQuestionId().equalsIgnoreCase(questionId.trim())) {
                foundIndex = i;
                break;
            }
        }
        if (foundIndex == -1) {
            throw new InvalidQuizInputException("Question ID not found: " + questionId);
        }
        for (int i = foundIndex; i < questionCount - 1; i++) {
            questions[i] = questions[i + 1];
        }
        questions[--questionCount] = null;
    }

    public String generateNextQuestionId() {
        return String.format("Q%03d", questionCount + 1);
    }

    // ==================== GEMINI AI SLIDE GENERATOR ====================

    public int generateQuestionsFromSlides(String topic, String slideContent, int numQuestions, AIHelper aiHelper)
            throws AIServiceException, InvalidQuizInputException {
        if (topic == null || topic.trim().isEmpty()) {
            throw new InvalidQuizInputException("Please enter a topic name for your slides.");
        }
        if (slideContent == null || slideContent.trim().isEmpty()) {
            throw new InvalidQuizInputException("Please paste your slide notes first.");
        }
        if (numQuestions < 1 || numQuestions > 20) {
            throw new InvalidQuizInputException("Please choose between 1 and 20 questions.");
        }

        String prompt = "You are a university tutor. Based ONLY on the lecture slide notes below, "
                + "generate exactly " + numQuestions + " quiz questions (a mix of MCQ and Fill-in-the-Blank) "
                + "for the topic '" + topic.trim() + "'.\n"
                + "Output ONLY " + numQuestions + " lines in these exact pipe-delimited formats with no numbering, markdown, or extra text:\n"
                + "MCQ|TEMP|" + topic.trim() + "|QuestionText|OptionA|OptionB|OptionC|OptionD|CorrectLetter\n"
                + "FILL|TEMP|" + topic.trim() + "|Sentence with _____ blank|ExactSingleWordOrShortAnswer\n\n"
                + "SLIDE NOTES:\n" + slideContent;

        String rawReply = aiHelper.ask(prompt).replace("```", "").trim();
        String[] lines = rawReply.split("\\r?\\n");
        int addedCount = 0;

        for (int i = 0; i < lines.length; i++) {
            if (addedCount >= numQuestions) break;
            String line = lines[i].trim();
            if (line.isEmpty()) continue;

            String[] p = line.split("\\|", -1);
            if (p[0].equalsIgnoreCase("MCQ") && p.length >= 9) {
                String[] opts = { p[4].trim(), p[5].trim(), p[6].trim(), p[7].trim() };
                Question q = new MCQQuestion(
                    generateNextQuestionId(), topic.trim(), p[3].trim(), opts, p[8].trim());
                addQuestion(q);
                addedCount++;
            } else if (p[0].equalsIgnoreCase("FILL") && p.length >= 5) {
                Question q = new FillBlankQuestion(
                    generateNextQuestionId(), topic.trim(), p[3].trim(), p[4].trim());
                addQuestion(q);
                addedCount++;
            }
        }

        if (addedCount == 0) {
            throw new AIServiceException("AI could not format questions from those slides. Please try again.");
        }
        return addedCount;
    }

    // ==================== ATTEMPT OPERATIONS ====================

    public void addAttempt(QuizAttempt attempt) {
        if (attemptCount == attempts.length) {
            expandAttempts();
        }
        attempts[attemptCount++] = attempt;
    }

    public String generateNextAttemptId() {
        return String.format("A%03d", attemptCount + 1);
    }

    public User[] getUsers() { return users; }
    public int getUserCount() { return userCount; }
    public Question[] getQuestions() { return questions; }
    public int getQuestionCount() { return questionCount; }
    public QuizAttempt[] getAttempts() { return attempts; }
    public int getAttemptCount() { return attemptCount; }
}