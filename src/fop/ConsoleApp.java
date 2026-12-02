package fop;

import java.util.Scanner;

/** Runs the Scanner-based sign-in and study menus required for the assignment. */
public class ConsoleApp {
    /** Starts the console program, loads saved records, and handles menu choices. */
    public static void main(String[] args) {
        QuizManager manager = new QuizManager();
        FileManager fileManager = new FileManager();
        AIHelper aiHelper = new AIHelper();
        Scanner scanner = new Scanner(System.in);

        fileManager.loadAllData(manager);
        System.out.println("=== Smart Slide-to-Quiz Tutor (Scanner Menu) ===");

        User currentUser = null;
        while (currentUser == null) {
            System.out.println("\n1. Login   2. Sign Up   3. Exit");
            System.out.print("Choice: ");
            String authChoice = scanner.nextLine().trim();

            try {
                if (authChoice.equals("1")) {
                    System.out.print("User ID: ");
                    String id = scanner.nextLine();
                    System.out.print("Password: ");
                    String pw = scanner.nextLine();
                    currentUser = manager.login(id, pw);
                } else if (authChoice.equals("2")) {
                    System.out.print("New User ID (e.g. U002): ");
                    String id = scanner.nextLine();
                    System.out.print("Your Name: ");
                    String name = scanner.nextLine();
                    System.out.print("Password: ");
                    String pw = scanner.nextLine();
                    currentUser = manager.signUp(id, name, pw);
                    fileManager.writeUsers(manager);
                    System.out.println("Account created!");
                } else if (authChoice.equals("3")) {
                    scanner.close();
                    return;
                } else {
                    System.out.println("Invalid choice. Enter 1, 2, or 3.");
                }
            } catch (InvalidQuizInputException e) {
                System.out.println("Error: " + e.getMessage());
            } catch (java.io.IOException e) {
                System.out.println("[File Error]: Could not save the account. " + e.getMessage());
            }
        }

        System.out.println("\nWelcome, " + currentUser.getName() + "!");
        boolean running = true;

        while (running) {
            System.out.println("\n--- MAIN MENU ---");
            System.out.println("1. Generate Quiz from Slide Notes (ILMU AI)");
            System.out.println("2. Take Quiz by Topic");
            System.out.println("3. View / Delete Questions");
            System.out.println("4. Export Study Report (.txt)");
            System.out.println("5. Save & Exit");
            System.out.print("Choice: ");
            String choice = scanner.nextLine().trim();

            try {
                if (choice.equals("1")) {
                    System.out.print("Enter Topic Name (e.g. Java OOP): ");
                    String topic = scanner.nextLine();
                    System.out.print("How many questions to generate? (1-20): ");
                    int numQuestions = Integer.parseInt(scanner.nextLine().trim());
                    System.out.println("Paste your slide notes below (type END on a new line when done):");
                    StringBuilder slides = new StringBuilder();
                    while (true) {
                        String line = scanner.nextLine();
                        if (line.trim().equalsIgnoreCase("END")) break;
                        slides.append(line).append("\n");
                    }
                    int count = manager.generateQuestionsFromSlides(topic, slides.toString(), numQuestions, aiHelper);
                    fileManager.writeQuestions(manager);
                    System.out.println("Success! ILMU AI generated and saved " + count + " questions.");

                } else if (choice.equals("2")) {
                    System.out.print("Enter Topic to Practice: ");
                    String topic = scanner.nextLine();
                    Question[] quiz = manager.getQuestionsByTopic(topic);
                    if (quiz.length == 0) {
                        System.out.println("No questions found for topic: " + topic);
                        continue;
                    }
                    int earnedMarks = 0;
                    int totalMarks = 0;

                    for (int i = 0; i < quiz.length; i++) {
                        Question q = quiz[i];
                        totalMarks += q.getPoints();
                        System.out.println("\n" + q.displayQuestion());
                        System.out.print("Your Answer: ");
                        String ans = scanner.nextLine();

                        if (q.checkAnswer(ans)) {
                            System.out.println("Correct! (+" + q.getPoints() + " marks)");
                            earnedMarks += q.getPoints();
                        } else {
                            System.out.println("Incorrect! Correct answer: " + q.getCorrectAnswer());
                            System.out.print("Ask ILMU AI Tutor why? (y/n): ");
                            if (scanner.nextLine().trim().equalsIgnoreCase("y")) {
                                try {
                                    String explanation = aiHelper.ask(
                                        "Explain briefly why '" + ans + "' is wrong and '"
                                        + q.getCorrectAnswer() + "' is right for: " + q.getPrompt());
                                    System.out.println("\n[AI Tutor]:\n" + explanation);
                                } catch (AIServiceException e) {
                                    System.out.println("[AI Fallback]: " + e.getMessage());
                                }
                            }
                        }
                    }
                    fileManager.recordAttempt(manager, new QuizAttempt(
                        manager.generateNextAttemptId(), currentUser.getUserId(), topic, earnedMarks, totalMarks));
                    System.out.println("\nQuiz Finished! Total Marks: " + earnedMarks + " / " + totalMarks);

                } else if (choice.equals("3")) {
                    Question[] all = manager.getQuestions();
                    for (int i = 0; i < manager.getQuestionCount(); i++) {
                        System.out.println(all[i].toFileString());
                    }
                    System.out.print("Enter Question ID to delete (or press Enter to skip): ");
                    String delId = scanner.nextLine().trim();
                    if (!delId.isEmpty()) {
                        Question[] previous = java.util.Arrays.copyOf(manager.getQuestions(), manager.getQuestionCount());
                        manager.deleteQuestion(delId);
                        try {
                            fileManager.writeQuestions(manager);
                            System.out.println("Deleted " + delId);
                        } catch (java.io.IOException e) {
                            manager.restoreQuestions(previous);
                            throw e;
                        }
                    }

                } else if (choice.equals("4")) {
                    String reportPath = fileManager.exportStudyReport(manager, currentUser.getUserId());
                    System.out.println("Study report exported to: " + reportPath);

                } else if (choice.equals("5")) {
                    fileManager.saveAllData(manager);
                    System.out.println("All data saved. Goodbye!");
                    running = false;
                } else {
                    System.out.println("Invalid menu choice.");
                }
            } catch (NumberFormatException e) {
                System.out.println("[Input Error]: Please enter a valid number for question count.");
            } catch (AIServiceException e) {
                System.out.println("[AI Service Offline Fallback]: " + e.getMessage());
            } catch (InvalidQuizInputException e) {
                System.out.println("[Input Error]: " + e.getMessage());
            } catch (java.io.IOException e) {
                System.out.println("[File Error]: Could not save project data. " + e.getMessage());
            }
        }
        scanner.close();
    }
}
