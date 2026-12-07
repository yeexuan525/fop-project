package fop;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.Base64;

/** Stores small profile pictures as Base64 text records so no image data is lost on restart. */
public final class AvatarStore {
    private record Avatar(String userId, String mimeType, String data) {}
    private Avatar[] avatars = new Avatar[8];
    private int avatarCount;

    /** Loads saved profile pictures from avatars.txt. */
    public void load() throws IOException {
        Path file = AppStorage.path("avatars.txt");
        if (!Files.exists(file)) return;
        for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            String[] fields = line.split("\\|", -1);
            if (fields.length != 3 || fields[0].isBlank()
                    || !(fields[1].equals("image/png") || fields[1].equals("image/jpeg") || fields[1].equals("image/webp"))) continue;
            try {
                Base64.getDecoder().decode(fields[2]);
                setMemory(fields[0], fields[1], fields[2]);
            } catch (IllegalArgumentException ignored) { /* Skip damaged image data. */ }
        }
    }

    /** Returns a data URL for the student's image or an empty string when none is saved. */
    public String getDataUrl(String userId) {
        int index = find(userId);
        return index < 0 ? "" : "data:" + avatars[index].mimeType() + ";base64," + avatars[index].data();
    }

    /** Saves one validated image for its owner and persists the text file atomically. */
    public void save(String userId, String mimeType, byte[] bytes) throws IOException {
        String encoded = Base64.getEncoder().encodeToString(bytes);
        int index = find(userId);
        Avatar old = index < 0 ? null : avatars[index];
        setMemory(userId, mimeType, encoded);
        try { write(); }
        catch (IOException e) {
            if (old == null) avatars[--avatarCount] = null;
            else avatars[index] = old;
            throw e;
        }
    }

    private int find(String userId) {
        for (int i = 0; i < avatarCount; i++) if (avatars[i].userId().equalsIgnoreCase(userId)) return i;
        return -1;
    }

    private void setMemory(String userId, String mimeType, String data) {
        int index = find(userId);
        if (index >= 0) { avatars[index] = new Avatar(userId, mimeType, data); return; }
        if (avatarCount == avatars.length) avatars = Arrays.copyOf(avatars, avatars.length * 2);
        avatars[avatarCount++] = new Avatar(userId, mimeType, data);
    }

    private void write() throws IOException {
        Path target = AppStorage.path("avatars.txt");
        Path temporary = Files.createTempFile(target.getParent(), "avatars-", ".tmp");
        try {
            StringBuilder text = new StringBuilder();
            for (int i = 0; i < avatarCount; i++) text.append(avatars[i].userId()).append('|')
                    .append(avatars[i].mimeType()).append('|').append(avatars[i].data()).append(System.lineSeparator());
            Files.writeString(temporary, text, StandardCharsets.UTF_8);
            Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally { Files.deleteIfExists(temporary); }
    }
}
