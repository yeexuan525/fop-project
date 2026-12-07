package fop;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

/** Resolves SCOREUP's plain-text data files to a configurable storage directory. */
public final class AppStorage {
    private static final Path ROOT = storageRoot();

    private AppStorage() {}

    private static Path storageRoot() {
        String configured = System.getenv("SCOREUP_DATA_DIR");
        if (configured == null || configured.isBlank()) return Path.of(".").toAbsolutePath().normalize();
        return Path.of(configured.trim()).toAbsolutePath().normalize();
    }

    public static Path path(String fileName) { return ROOT.resolve(fileName); }

    public static Path path(String directory, String fileName) { return ROOT.resolve(directory).resolve(fileName); }

    /** Creates the data directory and seeds a fresh Render disk with the bundled quiz bank. */
    public static void initialize() throws IOException {
        Files.createDirectories(ROOT);
        Path bundledQuestions = Path.of("questions.txt").toAbsolutePath().normalize();
        Path storedQuestions = path("questions.txt");
        if (!bundledQuestions.equals(storedQuestions) && Files.isRegularFile(bundledQuestions)
                && !Files.exists(storedQuestions)) {
            Files.copy(bundledQuestions, storedQuestions, StandardCopyOption.COPY_ATTRIBUTES);
        }
    }
}
