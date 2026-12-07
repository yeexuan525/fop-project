package fop;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.Base64;
import java.util.UUID;

/** Manages private student calendar events using plain arrays and a TXT file. */
public final class ScheduleManager {
    private ScheduleEvent[] events = new ScheduleEvent[16];
    private int eventCount;

    /** Loads saved calendar events while skipping invalid or incomplete file lines. */
    public void load() throws IOException {
        Path file = AppStorage.path("schedule.txt");
        if (!Files.exists(file)) return;
        for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            String[] fields = line.split("\\|", -1);
            if (fields.length != 8 || !fields[0].matches("[a-fA-F0-9-]{36}") || fields[1].isBlank()) continue;
            try {
                String title = decode(fields[2]);
                String notes = decode(fields[3]);
                int reminder = Integer.parseInt(fields[7]);
                validate(title, fields[4], fields[5], fields[6], reminder);
                append(new ScheduleEvent(fields[0], fields[1], title, notes, fields[4], fields[5], fields[6], reminder));
            } catch (IllegalArgumentException | InvalidQuizInputException ignored) {
                // Ignore a malformed event without preventing other saved events from loading.
            }
        }
    }

    /** Returns an array containing only the signed-in student's events. */
    public ScheduleEvent[] getEvents(String userId) {
        ScheduleEvent[] result = new ScheduleEvent[eventCount];
        int count = 0;
        for (int i = 0; i < eventCount; i++) {
            if (events[i].getUserId().equalsIgnoreCase(userId)) result[count++] = events[i];
        }
        return Arrays.copyOf(result, count);
    }

    /** Creates and persists a new exam or study task for one student. */
    public ScheduleEvent create(String userId, String title, String notes, String date, String time,
            String type, int reminderMinutes) throws IOException, InvalidQuizInputException {
        String cleanTitle = title == null ? "" : title.strip();
        String cleanNotes = notes == null ? "" : notes.strip();
        validate(cleanTitle, date, time, type, reminderMinutes);
        ScheduleEvent event = new ScheduleEvent(UUID.randomUUID().toString(), userId, cleanTitle,
                cleanNotes, date, time, type, reminderMinutes);
        append(event);
        try { save(); }
        catch (IOException e) { events[--eventCount] = null; throw e; }
        return event;
    }

    /** Updates an event only when it belongs to the requesting student. */
    public ScheduleEvent update(String userId, String id, String title, String notes, String date,
            String time, String type, int reminderMinutes) throws IOException, InvalidQuizInputException {
        int index = findOwned(userId, id);
        if (index < 0) throw new InvalidQuizInputException("That calendar event could not be found.");
        String cleanTitle = title == null ? "" : title.strip();
        String cleanNotes = notes == null ? "" : notes.strip();
        validate(cleanTitle, date, time, type, reminderMinutes);
        ScheduleEvent old = events[index];
        events[index] = new ScheduleEvent(id, userId, cleanTitle, cleanNotes, date, time, type, reminderMinutes);
        try { save(); }
        catch (IOException e) { events[index] = old; throw e; }
        return events[index];
    }

    /** Deletes a student's event without affecting another student's calendar. */
    public void delete(String userId, String id) throws IOException, InvalidQuizInputException {
        int index = findOwned(userId, id);
        if (index < 0) throw new InvalidQuizInputException("That calendar event could not be found.");
        ScheduleEvent old = events[index];
        events[index] = events[--eventCount];
        events[eventCount] = null;
        try { save(); }
        catch (IOException e) { events[eventCount++] = events[index]; events[index] = old; throw e; }
    }

    /** Serializes only the requesting student's schedule as JSON. */
    public String toJson(String userId) {
        StringBuilder json = new StringBuilder("{\"events\":[");
        ScheduleEvent[] mine = getEvents(userId);
        for (int i = 0; i < mine.length; i++) {
            if (i > 0) json.append(',');
            ScheduleEvent event = mine[i];
            json.append("{\"id\":").append(AIHelper.quote(event.getId()))
                    .append(",\"title\":").append(AIHelper.quote(event.getTitle()))
                    .append(",\"notes\":").append(AIHelper.quote(event.getNotes()))
                    .append(",\"date\":").append(AIHelper.quote(event.getDate()))
                    .append(",\"time\":").append(AIHelper.quote(event.getTime()))
                    .append(",\"type\":").append(AIHelper.quote(event.getType()))
                    .append(",\"reminderMinutes\":").append(event.getReminderMinutes()).append('}');
        }
        return json.append("]}").toString();
    }

    private int findOwned(String userId, String id) {
        for (int i = 0; i < eventCount; i++) {
            if (events[i].getUserId().equalsIgnoreCase(userId) && events[i].getId().equals(id)) return i;
        }
        return -1;
    }

    private void append(ScheduleEvent event) {
        if (eventCount == events.length) events = Arrays.copyOf(events, events.length * 2);
        events[eventCount++] = event;
    }

    private static void validate(String title, String date, String time, String type, int reminder)
            throws InvalidQuizInputException {
        if (title == null || title.isBlank() || title.length() > 120 || title.contains("|")
                || title.matches("(?s).*\\p{Cntrl}.*")) {
            throw new InvalidQuizInputException("Enter a title of 1 to 120 characters.");
        }
        if (date == null || time == null) throw new InvalidQuizInputException("Choose a valid date and time.");
        try { LocalDate.parse(date); LocalTime.parse(time); }
        catch (DateTimeParseException e) { throw new InvalidQuizInputException("Choose a valid date and time."); }
        if (type == null || type.length() > 32 || type.contains("|") || type.matches("(?s).*\\p{Cntrl}.*")) {
            throw new InvalidQuizInputException("Use a short event type without control characters.");
        }
        if (reminder < 0 || reminder > 10080) {
            throw new InvalidQuizInputException("Choose a reminder between 0 and 10,080 minutes.");
        }
    }

    private static String encode(String value) {
        return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static String decode(String value) {
        return new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8);
    }

    private void save() throws IOException {
        Path target = AppStorage.path("schedule.txt");
        Path temporary = Files.createTempFile(target.getParent(), "schedule-", ".tmp");
        try {
            StringBuilder text = new StringBuilder();
            for (int i = 0; i < eventCount; i++) {
                ScheduleEvent e = events[i];
                text.append(e.getId()).append('|').append(e.getUserId()).append('|').append(encode(e.getTitle()))
                        .append('|').append(encode(e.getNotes())).append('|').append(e.getDate()).append('|')
                        .append(e.getTime()).append('|').append(e.getType()).append('|').append(e.getReminderMinutes())
                        .append(System.lineSeparator());
            }
            Files.writeString(temporary, text, StandardCharsets.UTF_8);
            Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally { Files.deleteIfExists(temporary); }
    }
}
