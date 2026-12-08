# SCOREUP

SCOREUP is a Java-backed website for practicing quizzes and planning exam revision. The Java server handles accounts, material processing, grading, and text-file persistence. The browser uses HTML, CSS, and JavaScript. The console app remains available.

The website includes a monthly study calendar for exams and study tasks, optional browser reminders while the website is open, a per-account profile picture, and ten achievement badges. Earned badges grant study points that unlock profile color themes.

## Run locally

From the project folder, use JDK 16 or newer. The project needs no external Java libraries.

```powershell
javac --release 16 -encoding UTF-8 -d build/classes src/fop/*.java
java -cp build/classes fop.WebServer
```

Open [http://localhost:8080](http://localhost:8080). If port 8080 is in use, run `java -cp build/classes fop.WebServer 8081` and open port 8081. For the console app, run `java -cp build/classes fop.ConsoleApp`. Run one program at a time against the same data directory.

## Hosting one shared website

To let everyone use one site without entering their own AI key, deploy a single copy of this Java server. The server reads the hosting platform's `PORT` environment variable and listens for external web requests when `PORT` is set. Configure `AI_PROVIDER=GEMINI`, `GEMINI_API_KEY`, and `GEMINI_MODEL=gemini-3.5-flash-lite` as server-side environment variables/secrets; never add the key to frontend files. All users of that server share the provider's usage and quota. This project stores accounts, learning data, and uploaded materials in TXT files and the `materials/` folder under its working directory, so the host must provide persistent storage there or the data will be lost after restarts/redeploys.

Create an account with your email and an eight-character password, or sign in with an existing account ID. The two starter Java topics let you try timed or untimed quizzes, the heatmap, history, and the mistake notebook before configuring AI.

## Enable AI

AIHelper supports ILMU and Gemini. Copy `config.example.txt` to the ignored `config.txt`, then set the key for your selected provider. ILMU is the default. To use Gemini multimodal question generation for PDF/image uploads, set `AI_PROVIDER=GEMINI`, add `GEMINI_API_KEY`, and choose a Gemini model in `MODEL`. To use ILMU text generation, use `AI_PROVIDER=ILMU`, add `ILMU_API_KEY`, and choose an ILMU model. You may alternatively set `ILMU_API_KEY`, `GEMINI_API_KEY`, and `AI_PROVIDER` as server environment variables. Never commit `config.txt` or share a real key. See the [ILMU API extension](https://marketplace.visualstudio.com/items?itemName=slumberjer.ilmucode-vscode) for ILMU setup.

Users can also set a personal key in **Profile → Use your own AI API key**. This key is kept in browser-tab memory, sent only with AI requests, and cleared on refresh, sign-out, provider change, or session expiry. It is not written to profile data, browser storage, project files, or AI logs. A deployed website should use HTTPS and a trusted server because the key passes through the SCOREUP Java backend before reaching the selected provider.

For password reset emails, add `SMTP_USER` and `SMTP_APP_PASSWORD` to the same ignored `config.txt`. Use a Gmail account with two-step verification and its Google App Password; the app sends a short-lived reset code from that account. Google notes that App Passwords require 2-Step Verification and may be unavailable for some accounts. See [Google's App Password instructions](https://support.google.com/accounts/answer/185833). Never commit `config.txt` or share the App Password.

The Materials page opens YouTube search results for a saved topic or custom description in a new tab. This direct-link flow does not require a `YOUTUBE_API_KEY` and does not embed video results in the website.

Upload a PDF, DOCX, legacy PPT (.ppt), PPTX, TXT, PNG, JPG, or WebP file of up to 10 MB to your material library. Legacy .ppt files can be uploaded and stored, but their contents cannot be extracted for AI quiz generation; save them as PPTX first to generate questions. Java extracts document body and slide text from DOCX and PPTX files. Text-based materials work with either provider. Gemini can also receive PDF and image attachments directly; ILMU uses pasted/extracted text for those formats. Legacy .doc files are not accepted and should be converted before upload.

The app retains the generated questions in the shared question bank. Uploaded files are processed during generation. New accounts store salted password hashes. Existing accounts keep their original login behavior.

## Data files

- `users.txt` stores account email, nickname, password representation, and username. Older three-field records still load with the email prefix as their initial username.
- `questions.txt` stores the existing pipe-delimited multiple-choice and fill-in-the-blank records.
- `results.txt` stores the existing attempt ID, account, topic, score, and available marks. New attempts may append Base64 fields for the question, submitted answer, and expected answer of each mistake. Older attempts contribute to the heatmap and history.
- `favorites.txt` stores one `userId|questionId` pair per saved question.
- `materials.txt` stores each user's uploaded material details and generated question IDs; uploaded originals are stored in the ignored `materials/` folder.
- `folders.txt` stores each user's material folder names.
- `ai_chats.txt` stores tutor questions and replies, with the text encoded in Base64.
- `schedule.txt` stores each student's calendar events, including event type, date, time, notes, and reminder interval.
- `avatars.txt` stores profile pictures as Base64 text records. Both files are ignored by Git because they may contain private student information.
- `study_report.txt` is produced when a user exports their study report.

Some browser-only settings and progress (such as theme/sidebar preferences, avatar presets, topic colors, pet state, XP/tasks, and online-time totals) are currently stored in `localStorage`, not in Java TXT files. They persist in that browser for that account and are not shared with another browser/device. If the assignment requires every piece of application data to be stored in TXT files, this remains a compliance gap to address; the Java account, quiz, attempt, material, schedule, and avatar data use the text-file storage described above.

The heatmap uses total earned marks divided by total available marks per topic. Revision suggestions rank topics from lowest to highest. Quick review gives five minutes for up to five questions on the lowest-scoring topic, with previously missed questions first when they are still in the bank.

## NetBeans

Open this folder in NetBeans as an existing Java with Ant project. The included nbproject and build.xml configure Java 16. Run Project starts fop.WebServer. To demonstrate the required Scanner menu, right-click src/fop/ConsoleApp.java and choose Run File. Copy config.example.txt to the ignored config.txt in the project folder and add your ILMU API key locally.

## Text file formats

- users.txt: userId|name|password|username. Older three-field records still load with their email prefix as the initial username. New accounts store a salted password hash.
- questions.txt: MCQ|id|topic|prompt|optionA|optionB|optionC|optionD|correctLetter, or FILL|id|topic|prompt|answer.
- results.txt: attemptId|userId|topic|score|totalMarks followed by groups of Base64(prompt)|Base64(answer)|Base64(expectedAnswer) for each mistake. Old five-field records still load.
- study_report.txt: exported personal progress report.
- ai_log.txt: successful AI prompts and replies shown to users.
- schedule.txt: eventId|userId|Base64(title)|Base64(notes)|YYYY-MM-DD|HH:mm|exam-or-study|reminderMinutes.
- avatars.txt: userId|image/png-or-image/jpeg-or-image/webp|Base64(image bytes).
