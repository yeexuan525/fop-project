# Study Tutor

Study Tutor is a Java-backed website for practicing quizzes and planning exam revision. The Java server handles accounts, material processing, grading, and text-file persistence. The browser uses HTML, CSS, and JavaScript. The console app remains available.

## Run locally

From the project folder, use JDK 16 or newer. The project needs no external Java libraries.

```powershell
javac --release 16 -encoding UTF-8 -d build/classes src/fop/*.java
java -cp build/classes fop.WebServer
```

Open [http://localhost:8080](http://localhost:8080). If port 8080 is in use, run `java -cp build/classes fop.WebServer 8081` and open port 8081. For the console app, run `java -cp build/classes fop.ConsoleApp`. Run one program at a time against the same data directory.

Create an account with your email and an eight-character password, or sign in with an existing account ID. The two starter Java topics let you try timed or untimed quizzes, the heatmap, history, and the mistake notebook before configuring AI.

## Enable Gemini

Set the server environment variable `GEMINI_API_KEY`, or copy `config.example.txt` to the ignored `config.txt` and set its `API_KEY` locally. The example also shows the optional `MODEL` setting. Generation and the tutor need an internet connection and a Gemini key with model access. [Gemini API documentation](https://ai.google.dev/api/generate-content)

Upload a PDF, DOCX, PPTX, or TXT file of up to 10 MB, or paste up to 150,000 characters. Java extracts document body and slide text from DOCX and PPTX files. For image-only slides or legacy .doc/.ppt files, export them to PDF first. PDFs are sent to Gemini in the request. For the other formats, Gemini receives the extracted text. [Gemini document processing](https://ai.google.dev/gemini-api/docs/document-processing)

The app retains the generated questions in the shared question bank. Uploaded files are processed during generation. New accounts store salted password hashes. Existing accounts keep their original login behavior.

## Data files

- `users.txt` stores account ID, display name, and the stored password representation.
- `questions.txt` stores the existing pipe-delimited multiple-choice and fill-in-the-blank records.
- `results.txt` stores the existing attempt ID, account, topic, score, and available marks. New attempts may append Base64 fields for the question, submitted answer, and expected answer of each mistake. Older attempts contribute to the heatmap and history.
- `study_report.txt` is produced when a user exports their study report.

The heatmap uses total earned marks divided by total available marks per topic. Revision suggestions rank topics from lowest to highest. Quick review gives five minutes for up to five questions on the lowest-scoring topic, with previously missed questions first when they are still in the bank.

## NetBeans

Open this folder in NetBeans as an existing Java with Ant project. The included nbproject and build.xml configure Java 16. Run Project starts fop.WebServer. To demonstrate the required Scanner menu, right-click src/fop/ConsoleApp.java and choose Run File. Copy config.example.txt to the ignored config.txt in the project folder and add your Gemini API key locally.

## Text file formats

- users.txt: userId|name|password. New accounts store a salted password hash. Existing password records still load.
- questions.txt: MCQ|id|topic|prompt|optionA|optionB|optionC|optionD|correctLetter, or FILL|id|topic|prompt|answer.
- results.txt: attemptId|userId|topic|score|totalMarks followed by groups of Base64(prompt)|Base64(answer)|Base64(expectedAnswer) for each mistake. Old five-field records still load.
- study_report.txt: exported personal progress report.
- ai_log.txt: successful AI prompts and replies shown to users.
