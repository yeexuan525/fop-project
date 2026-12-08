package fop;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

/** Resolves SCOREUP's plain-text data files to a configurable storage directory. */
public final class AppStorage {
    private static final Path PROJECT_ROOT = findProjectRoot();
    private static final Path ROOT = storageRoot();
    private static final String[] PERSISTED_TEXT_FILES = {
        "users.txt", "questions.txt", "results.txt", "materials.txt", "folders.txt",
        "ai_chats.txt", "favorites.txt", "schedule.txt", "avatars.txt", "sessions.txt"
    };

    private AppStorage() {}

    private static Path storageRoot() {
        String configured = System.getenv("SCOREUP_DATA_DIR");
        if (configured == null || configured.isBlank()) return PROJECT_ROOT;
        return Path.of(configured.trim()).toAbsolutePath().normalize();
    }

    private static Path findProjectRoot() {
        Path working = Path.of(".").toAbsolutePath().normalize();
        Path root = findProjectRootFrom(working);
        if (root != null) return root;
        try {
            Path classes = codeDirectory();
            root = findProjectRootFrom(classes);
            if (root != null) return root;
        } catch (Exception ignored) { /* Fall back to the process directory if launched outside the project. */ }
        return working;
    }

    private static Path codeDirectory() throws Exception {
        Path location = Path.of(AppStorage.class.getProtectionDomain().getCodeSource().getLocation().toURI())
                .toAbsolutePath().normalize();
        return Files.isDirectory(location) ? location : location.getParent();
    }

    private static Path findProjectRootFrom(Path start) {
        Path candidate = start;
        for (int depth = 0; candidate != null && depth < 8; depth++, candidate = candidate.getParent()) {
            if (Files.isDirectory(candidate.resolve("frontend"))
                    && Files.isDirectory(candidate.resolve("src").resolve("fop"))) return candidate;
        }
        return null;
    }

    public static Path path(String fileName) { return ROOT.resolve(fileName); }

    public static Path path(String directory, String fileName) { return ROOT.resolve(directory).resolve(fileName); }

    /** Creates the data directory and seeds a fresh Render disk with the bundled quiz bank. */
    public static void initialize() throws IOException {
        Files.createDirectories(ROOT);
        migrateLegacyWorkingDirectory();
        Path bundledQuestions = PROJECT_ROOT.resolve("questions.txt");
        Path storedQuestions = path("questions.txt");
        if (!bundledQuestions.equals(storedQuestions) && Files.isRegularFile(bundledQuestions)
                && !Files.exists(storedQuestions)) {
            Files.copy(bundledQuestions, storedQuestions, StandardCopyOption.COPY_ATTRIBUTES);
        }
    }

    private static void migrateLegacyWorkingDirectory() throws IOException {
        Path[] previousRoots = new Path[2];
        previousRoots[0] = Path.of(".").toAbsolutePath().normalize();
        try { previousRoots[1] = codeDirectory(); }
        catch (Exception ignored) { /* The process directory remains a migration source. */ }
        for (Path previousRoot : previousRoots) {
            if (previousRoot == null || previousRoot.equals(ROOT)) continue;
            for (String fileName : PERSISTED_TEXT_FILES) {
                Path previous = previousRoot.resolve(fileName);
                Path target = path(fileName);
                if (Files.isRegularFile(previous) && !Files.exists(target)) {
                    Files.copy(previous, target, StandardCopyOption.COPY_ATTRIBUTES);
                }
            }
        }
    }
}
