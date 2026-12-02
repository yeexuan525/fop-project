package fop;

/** Represents one student's dated study task or exam in the study calendar. */
public final class ScheduleEvent {
    private final String id;
    private final String userId;
    private final String title;
    private final String notes;
    private final String date;
    private final String time;
    private final String type;
    private final int reminderMinutes;

    public ScheduleEvent(String id, String userId, String title, String notes,
            String date, String time, String type, int reminderMinutes) {
        this.id = id;
        this.userId = userId;
        this.title = title;
        this.notes = notes;
        this.date = date;
        this.time = time;
        this.type = type;
        this.reminderMinutes = reminderMinutes;
    }

    public String getId() { return id; }
    public String getUserId() { return userId; }
    public String getTitle() { return title; }
    public String getNotes() { return notes; }
    public String getDate() { return date; }
    public String getTime() { return time; }
    public String getType() { return type; }
    public int getReminderMinutes() { return reminderMinutes; }
}
