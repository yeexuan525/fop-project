package fop;

import java.io.*;
import java.util.Scanner;

public class FileManager {
    private static final String USERS_FILE = "users.txt";
    private static final String QUESTIONS_FILE = "questions.txt";
    private static final String RESULTS_FILE = "results.txt";
    private static final String REPORT_FILE = "study_report.txt";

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
        File file = new File(USERS_FILE);
        if (!file.exists()) return;
        try (Scanner sc = new Scanner(file)) {
            while (sc.hasNextLine()) {
                String line = sc.nextLine().trim();
                if (line.isEmpty()) continue;
                String[] parts = line.split("\\|", -1);
                if (parts.length >= 3) {
                    manager.addLoadedUser(new User(parts[0], parts[1], parts[2]));
                }
            }
        } catch (Exception e) {
            System.err.println("Error loading users: " + e.getMessage());
        }
    }

    private void loadQuestions(QuizManager manager) {
        File file = new File(QUESTIONS_FILE);
        if (!file.exists()) return;
        try (Scanner sc = new Scanner(file)) {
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
        File file = new File(RESULTS_FILE);
        if (!file.exists()) return;
        try (Scanner sc = new Scanner(file)) {
            while (sc.hasNextLine()) {
                String line = sc.nextLine().trim();
                if (line.isEmpty()) continue;
                String[] parts = line.split("\\|", -1);
                if (parts.length >= 5) {
                    manager.addAttempt(new QuizAttempt(parts[0], parts[1], parts[2],
                            Integer.parseInt(parts[3]), Integer.parseInt(parts[4])));
                }
            }
        } catch (Exception e) {
            System.err.println("Error loading results: " + e.getMessage());
        }
    }

    public void saveUsers(QuizManager manager) {
        try (PrintWriter out = new PrintWriter(new FileWriter(USERS_FILE))) {
            for (int i = 0; i < manager.getUserCount(); i++) {
                out.println(manager.getUsers()[i].toFileString());
            }
        } catch (IOException e) {
            System.err.println("Error saving users: " + e.getMessage());
        }
    }

    public void saveQuestions(QuizManager manager) {
        try (PrintWriter out = new PrintWriter(new FileWriter(QUESTIONS_FILE))) {
            for (int i = 0; i < manager.getQuestionCount(); i++) {
                out.println(manager.getQuestions()[i].toFileString());
            }
        } catch (IOException e) {
            System.err.println("Error saving questions: " + e.getMessage());
        }
    }

    public void saveAttempts(QuizManager manager) {
        try (PrintWriter out = new PrintWriter(new FileWriter(RESULTS_FILE))) {
            for (int i = 0; i < manager.getAttemptCount(); i++) {
                out.println(manager.getAttempts()[i].toFileString());
            }
        } catch (IOException e) {
            System.err.println("Error saving attempts: " + e.getMessage());
        }
    }

    public String exportStudyReport(QuizManager manager, String userId) throws IOException {
        try (PrintWriter out = new PrintWriter(new FileWriter(REPORT_FILE))) {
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
        return REPORT_FILE;
    }
}