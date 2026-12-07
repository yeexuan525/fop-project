package fop;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.regex.Pattern;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** Sends account recovery codes through the Gmail SMTP service. */
public final class GmailMailer {
    private static final Pattern EMAIL = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");

    private GmailMailer() {}

    public static boolean isConfigured() {
        try {
            String[] settings = settings();
            return EMAIL.matcher(settings[0]).matches() && !settings[1].isBlank();
        } catch (IOException e) { return false; }
    }

    public static void sendResetCode(String recipient, String code) throws IOException {
        String[] settings = settings();
        String username = settings[0];
        String password = settings[1];
        if (!EMAIL.matcher(username).matches() || password.isBlank()) {
            throw new IOException("Password reset email is not configured. Set SMTP_USER and SMTP_APP_PASSWORD as environment variables or in config.txt.");
        }
        try (SSLSocket socket = (SSLSocket) SSLSocketFactory.getDefault().createSocket()) {
            socket.connect(new InetSocketAddress("smtp.gmail.com", 465), 12000);
            socket.setSoTimeout(15000);
            BufferedReader input = new BufferedReader(new java.io.InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            Writer output = new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8);
            expect(input, 220);
            command(input, output, "EHLO localhost", 250);
            command(input, output, "AUTH LOGIN", 334);
            command(input, output, Base64.getEncoder().encodeToString(username.getBytes(StandardCharsets.UTF_8)), 334);
            command(input, output, Base64.getEncoder().encodeToString(password.getBytes(StandardCharsets.UTF_8)), 235);
            command(input, output, "MAIL FROM:<" + username + ">", 250);
            command(input, output, "RCPT TO:<" + recipient + ">", 250, 251);
            command(input, output, "DATA", 354);
            String body = "Your SCOREUP password reset code is " + code
                    + ". It expires in 15 minutes. If you did not request this, you can ignore this email.";
            String encoded = Base64.getMimeEncoder(76, "\r\n".getBytes(StandardCharsets.US_ASCII))
                    .encodeToString(body.getBytes(StandardCharsets.UTF_8));
            output.write("From: SCOREUP <" + username + ">\r\n");
            output.write("To: <" + recipient + ">\r\n");
            output.write("Subject: SCOREUP password reset code\r\n");
            output.write("MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n");
            output.write("Content-Transfer-Encoding: base64\r\n\r\n" + encoded + "\r\n.\r\n");
            output.flush();
            expect(input, 250);
            command(input, output, "QUIT", 221);
        }
    }

    private static String[] settings() throws IOException {
        String username = configuredValue("SMTP_USER");
        String password = configuredValue("SMTP_APP_PASSWORD").replaceAll("\\s", "");
        return new String[] {username, password};
    }

    private static String configuredValue(String key) throws IOException {
        String environment = System.getenv(key);
        if (environment != null && !environment.isBlank()) return environment.trim();
        Path config = AppStorage.path("config.txt");
        if (!Files.exists(config)) return "";
        String prefix = key + "=";
        for (String line : Files.readAllLines(config, StandardCharsets.UTF_8)) {
            if (line.startsWith(prefix)) return line.substring(prefix.length()).trim();
        }
        return "";
    }

    private static void command(BufferedReader input, Writer output, String command, int... expected) throws IOException {
        output.write(command + "\r\n");
        output.flush();
        expect(input, expected);
    }

    private static void expect(BufferedReader input, int... expected) throws IOException {
        String line = input.readLine();
        if (line == null || line.length() < 3) throw new IOException("Gmail closed the email connection.");
        int code;
        try { code = Integer.parseInt(line.substring(0, 3)); }
        catch (NumberFormatException e) { throw new IOException("Gmail returned an unexpected email response."); }
        boolean accepted = false;
        for (int value : expected) if (value == code) accepted = true;
        if (!accepted) throw new IOException("Gmail could not send the reset email (SMTP " + code + ").");
        while (line.length() > 3 && line.charAt(3) == '-') {
            line = input.readLine();
            if (line == null) throw new IOException("Gmail closed the email connection.");
        }
    }
}
