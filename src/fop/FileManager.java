package fop;

import java.io.*;
import java.util.Scanner;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

/** Loads and saves accounts, questions, attempts, and study reports as text files. */
public class FileManager {
    private static final String USERS_FILE = "users.txt";
    private static final String QUESTIONS_FILE = "questions.txt";
    private static final String RESULTS_FILE = "results.txt";
    private static final String REPORT_FILE = "study_report.txt";

    /** Restores all saved application data when a program starts. */
    public void loadAllData(QuizManager manager) {
        loadUsers(manager);
        loadQuestions(manager);
        loadAttempts(manager);
    }

    public void saveAllData(QuizManager manager) {
        saveUsers(manager);
        saveQuestions(manager);
        saveAttempts(manager);
    }

    private void loadUsers(QuizManager manager) {
        File file = AppStorage.path(USERS_FILE).toFile();
        if (!file.exists()) return;
        try (Scanner sc = new Scanner(file, StandardCharsets.UTF_8)) {
            while (sc.hasNextLine()) {
                String line = sc.nextLine().trim();
                if (line.isEmpty()) continue;
                String[] parts = line.split("\\|", -1);
                if (parts.length >= 3) {
                    String username = parts.length >= 4 ? parts[3] : null;
                    manager.addLoadedUser(new User(parts[0], parts[1], parts[2], username));
                }
            }
        } catch (Exception e) {
            System.err.println("Error loading users: " + e.getMessage());
        }
    }

    private void loadQuestions(QuizManager manager) {
        File file = AppStorage.path(QUESTIONS_FILE).toFile();
        if (!file.exists()) return;
        try (Scanner sc = new Scanner(file, StandardCharsets.UTF_8)) {
            while (sc.hasNextLine()) {
                String line = sc.nextLine().trim();
                if (line.isEmpty()) continue;
                String[] parts = line.split("\\|", -1);
                if (parts[0].equalsIgnoreCase("MCQ") && parts.length >= 9) {
                    String[] opts = { parts[4], parts[5], parts[6], parts[7] };
                    manager.addQuestion(new MCQQuestion(parts[1], parts[2], parts[3], opts, parts[8]));
                } else if (parts[0].equalsIgnoreCase("FILL") && parts.length >= 5) {
                    manager.addQuestion(new FillBlankQuestion(parts[1], parts[2], parts[3], parts[4]));
                }
            }
        } catch (Exception e) {
            System.err.println("Error loading questions: " + e.getMessage());
        }
    }

    private void loadAttempts(QuizManager manager) {
        File file = AppStorage.path(RESULTS_FILE).toFile();
        if (!file.exists()) return;
        try (Scanner sc = new Scanner(file, StandardCharsets.UTF_8)) {
            while (sc.hasNextLine()) {
                String line = sc.nextLine().trim();
                if (line.isEmpty()) continue;
                String[] parts = line.split("\\|", -1);
                if (parts.length >= 5) {
                    manager.addAttempt(QuizAttempt.fromFile(line));
                }
            }
        } catch (Exception e) {
            System.err.println("Error loading results: " + e.getMessage());
        }
    }

    public void saveUsers(QuizManager manager) {
        try {
            writeUsers(manager);
        } catch (IOException e) {
            System.err.println("Error saving users: " + e.getMessage());
        }
    }

    public void saveQuestions(QuizManager manager) {
        try {
            writeQuestions(manager);
        } catch (IOException e) {
            System.err.println("Error saving questions: " + e.getMessage());
        }
    }

    public void saveAttempts(QuizManager manager) {
        try {
            writeAttempts(manager, null);
        } catch (IOException e) {
            System.err.println("Error saving results: " + e.getMessage());
        }
    }

    public void writeUsers(QuizManager manager) throws IOException {
        writeLines(USERS_FILE, manager.getUserCount(), i -> manager.getUsers()[i].toFileString());
    }

    public void writeQuestions(QuizManager manager) throws IOException {
        writeLines(QUESTIONS_FILE, manager.getQuestionCount(), i -> manager.getQuestions()[i].toFileString());
    }

    /** Saves a completed attempt before adding it to the in-memory array. */
    public void recordAttempt(QuizManager manager, QuizAttempt attempt) throws IOException {
        writeAttempts(manager, attempt);
        manager.addAttempt(attempt);
    }

    public void writeAttempts(QuizManager manager) throws IOException {
        writeAttempts(manager, null);
    }

    private void writeAttempts(QuizManager manager, QuizAttempt extra) throws IOException {
        int count = manager.getAttemptCount();
        writeLines(RESULTS_FILE, count + (extra == null ? 0 : 1),
                i -> i < count ? manager.getAttempts()[i].toFileString() : extra.toFileString());
    }

    private void writeLines(String file, int count, java.util.function.IntFunction<String> line) throws IOException {
        Path target = AppStorage.path(file);
        Path temporary = Files.createTempFile(target.getParent(), file + "-", ".tmp");
        try {
            try (BufferedWriter writer = Files.newBufferedWriter(temporary)) {
                for (int i = 0; i < count; i++) {
                    writer.write(line.apply(i));
                    writer.newLine();
                }
            }
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    /** Writes a text report containing the selected learner's quiz history. */
    public String exportStudyReport(QuizManager manager, String userId) throws IOException {
        Path report = AppStorage.path(REPORT_FILE);
        try (PrintWriter out = new PrintWriter(new FileWriter(report.toFile(), StandardCharsets.UTF_8))) {
            out.println("=== PERSONAL STUDY PROGRESS REPORT ===");
            out.println("User ID: " + userId);
            out.println("Total Questions in Bank: " + manager.getQuestionCount());
            out.println("--------------------------------------");
            for (int i = 0; i < manager.getAttemptCount(); i++) {
                QuizAttempt a = manager.getAttempts()[i];
                if (a.getUserId().equalsIgnoreCase(userId)) {
                    out.println(a.getAttemptId() + " | Topic: " + a.getTopic()
                            + " | Marks: " + a.getScore() + "/" + a.getTotalQuestions());
                }
            }
        }
        return report.toString();
    }
}
