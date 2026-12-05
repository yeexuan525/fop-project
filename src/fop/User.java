package fop;

import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/** Stores a learner account and checks legacy or salted password records. */
public class User {
    private static final String HASH_PREFIX = "pbkdf2$";
    private static final int ITERATIONS = 600_000;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final String userId;
    private final String name;
    private final String password;
    private final String username;

    public User(String userId, String name, String storedPassword) {
        this(userId, name, storedPassword, defaultUsername(userId));
    }

    public User(String userId, String name, String storedPassword, String username) {
        this.userId = userId;
        this.name = name;
        this.password = storedPassword;
        this.username = username == null || username.isBlank() ? defaultUsername(userId) : username.trim();
    }

    /** Creates an account with a salted password hash for persistent storage. */
    static User register(String userId, String name, String password) {
        return register(userId, name, password, defaultUsername(userId));
    }

    static User register(String userId, String name, String password, String username) {
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        Base64.Encoder encoder = Base64.getEncoder();
        String stored = HASH_PREFIX + encoder.encodeToString(salt) + "$"
                + encoder.encodeToString(derive(password, salt));
        return new User(userId, name, stored, username);
    }

    public String getUserId() { return userId; }
    public String getName() { return name; }
    public String getPassword() { return password; }
    public String getUsername() { return username; }

    private static String defaultUsername(String userId) {
        if (userId == null) return "";
        String value = userId.trim();
        int at = value.indexOf('@');
        return at > 0 ? value.substring(0, at) : value;
    }

    /** Checks an entered password against a legacy value or stored password hash. */
    public boolean checkPassword(String inputPassword) {
        if (inputPassword == null) return false;
        if (!password.startsWith(HASH_PREFIX)) return password.equals(inputPassword);
        String[] fields = password.split("\\$", -1);
        if (fields.length != 3) return false;
        try {
            Base64.Decoder decoder = Base64.getDecoder();
            return MessageDigest.isEqual(decoder.decode(fields[2]), derive(inputPassword, decoder.decode(fields[1])));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static byte[] derive(String password, byte[] salt) {
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, ITERATIONS, 256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("PBKDF2 is unavailable in this Java runtime.", e);
        } finally {
            spec.clearPassword();
        }
    }

    public String toFileString() {
        return userId + "|" + name + "|" + password + "|" + username;
    }
}
