# SCOREUP

[Open the live demo](https://scoreup-jbzz.onrender.com/)

> Render’s free tier may take about 30–50 seconds to start the site on the first visit.

SCOREUP is a Java-backed study website for turning learning materials and topics into quizzes, tracking revision, and building steady study habits.

## Features

- **AI quiz generation** from supported study files or a topic
- **Materials library** with folders, topics, and saved uploads
- **Interactive red panda companion** with happiness, coins, pet items, and XP-based levels
- **Mistake Notebook** for reviewing questions answered incorrectly
- **Study activity heatmap** and revision suggestions
- **Monthly study calendar** with editable events and reminders
- **AI study support** and related YouTube video links

## Screenshots

<p align="center">
  <img src="docs/screenshots/login.png" alt="SCOREUP sign-in screen" width="48%">
  <img src="docs/screenshots/overview.png" alt="SCOREUP overview dashboard" width="48%">
</p>
<p align="center">
  <img src="docs/screenshots/pet-companion.png" alt="SCOREUP red panda pet companion" width="48%">
  <img src="docs/screenshots/study-calendar.png" alt="SCOREUP monthly study calendar" width="48%">
</p>

## Technology

- **Backend:** Java 16-compatible code using the standard-library HTTP server
- **Frontend:** HTML5, CSS3, and vanilla JavaScript
- **AI providers:** Gemini API and ILMU API
- **Password reset:** Gmail SMTP
- **Deployment:** Docker on Render
- **Persistence:** Plain-text data files and uploaded files

## Project structure

    FOP/
    ├── src/fop/                 Java server, AI, quiz, user, and storage classes
    ├── frontend/                HTML, CSS, JavaScript, logo, and favicon
    ├── docs/screenshots/         README screenshots of the website
    ├── materials/               Uploaded study files (runtime data; Git-ignored)
    ├── nbproject/               NetBeans project settings
    ├── build.xml                NetBeans Ant build
    ├── Dockerfile                Render container build and launch
    ├── config.example.txt        Safe configuration template
    └── *.txt                     Local account, quiz, progress, and settings data

The main Java classes include WebServer.java for HTTP routes, QuizManager.java for quiz logic, AIHelper.java for provider requests, LearningMaterial.java for uploaded files, and FileManager.java for quiz data.

## Run locally

Open the project folder in NetBeans as an existing Java with Ant project and run the project. The local server uses port 8080 by default.

You can also compile and start it from PowerShell in the project folder. Use JDK 16 or newer:

    javac --release 16 -encoding UTF-8 -d build/classes src/fop/*.java
    java -cp build/classes fop.WebServer

Then open [http://localhost:8080](http://localhost:8080). If port 8080 is already in use, start the server with a different port:

    java -cp build/classes fop.WebServer 8081

For the console version, run fop.ConsoleApp from NetBeans or use:

    java -cp build/classes fop.ConsoleApp

Avoid running multiple server copies against the same data directory at the same time.

## Configure the application

### AI Configuration

Copy config.example.txt to config.txt and add the key for the provider you want. Keep config.txt private; it is excluded from Git.

- **Gemini:** Set AI_PROVIDER=GEMINI, GEMINI_API_KEY, and GEMINI_MODEL (or MODEL).
- **ILMU:** Set AI_PROVIDER=ILMU, ILMU_API_KEY, and MODEL (or ILMU_MODEL).

You can also provide supported settings as server environment variables. Gemini can process PDF and image attachments directly. ILMU uses text prompts. Users may enter a personal AI key under Profile; it stays in browser-tab memory and is sent with AI requests. Use HTTPS on a trusted server.

### Password Reset (SMTP)

To send password reset codes, set SMTP_USER and SMTP_APP_PASSWORD in config.txt or as environment variables. Use a Gmail account with two-step verification and a Google App Password. See [Google’s App Password instructions](https://support.google.com/accounts/answer/185833). Never commit the credentials.

### Supported File Uploads

SCOREUP accepts PDF, DOCX, PPT, PPTX, TXT, PNG, JPG, JPEG, and WebP files up to 10 MB.

DOCX and PPTX text is extracted by Java. Gemini can receive PDF and image attachments directly; ILMU uses extracted or pasted text. Legacy PPT files can be stored, but their contents are not extracted for AI quiz generation. Convert legacy PPT files to PPTX first. Legacy DOC files are not supported.

## Deploy on Render

The root Dockerfile compiles the Java source with Java 16 compatibility and runs the HTTP server. Create a Render Web Service from the repository using Docker.

Set the AI and SMTP credentials as Render environment variables or secrets. Render provides PORT to the server. Attach a persistent disk and set SCOREUP_DATA_DIR to its mount path, such as /var/data, so user accounts, quiz records, and uploaded materials survive restarts and redeploys.

A shared deployment uses the server’s AI provider configuration and quota. Do not put API keys in frontend files or commit config.txt.

## Data files

The application uses plain-text files for persistent records. Locally they are stored in the project data directory; on Render, point SCOREUP_DATA_DIR at persistent storage.

- **users.txt:** account email, nickname, username, and password representation
- **questions.txt:** generated and saved multiple-choice or fill-in-the-blank questions
- **results.txt:** quiz attempt scores and saved mistake details
- **favorites.txt:** saved question IDs by user
- **materials.txt:** uploaded material metadata and related question IDs
- **folders.txt:** user material folders
- **ai_chats.txt:** AI Tutor conversation records
- **schedule.txt:** calendar events, times, and reminders
- **avatars.txt:** profile image records
- **ai_log.txt:** successful AI prompts and replies
- **study_report.txt:** generated when a user exports a study report
- **materials/:** uploaded source files

The application also keeps some browser-specific preferences and progress in localStorage, including theme, pet state, XP/task state, and online-time totals. These stay in that browser and are not shared across devices.

Sensitive runtime files, uploaded materials, and config.txt are excluded by .gitignore.

## Team and course

**WIX1002 Fundamentals of Programming — Universiti Malaya**

| Team role | Contribution |
| --- | --- |
| Member 1 | Project introduction and system architecture |
| Member 2 | Core Java logic and business rules |
| Member 3 | AI feature and frontend–backend integration |
| Member 4 | Exception handling and file I/O |
