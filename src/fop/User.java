package fop;

public class User {
    private String userId;
    private String name;
    private String password;

    public User(String userId, String name, String password) {
        this.userId = userId;
        this.name = name;
        this.password = password;
    }

    public String getUserId() { return userId; }
    public String getName() { return name; }
    public String getPassword() { return password; }

    public boolean checkPassword(String inputPassword) {
        return this.password.equals(inputPassword);
    }

    public String toFileString() {
        return userId + "|" + name + "|" + password;
    }
}
