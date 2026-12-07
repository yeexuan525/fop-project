FROM eclipse-temurin:17-jdk-alpine

WORKDIR /app
COPY . .
RUN mkdir -p out && javac --release 16 -encoding UTF-8 -d out src/fop/*.java

ENV SCOREUP_DATA_DIR=/var/data
EXPOSE 8080
CMD ["java", "-cp", "out", "fop.WebServer"]
