package fop;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Comparator;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamReader;

final class LearningMaterial {
    static final int FILE_LIMIT = 10 * 1024 * 1024;
    static final int TEXT_LIMIT = 150_000;
    private static final int XML_LIMIT = 2 * 1024 * 1024;
    private static final int PACKAGE_LIMIT = 40 * 1024 * 1024;

    private record Slide(int number, String text) {}

    static boolean isPdf(byte[] data) {
        return data.length >= 5 && new String(data, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-");
    }

    static String readText(String extension, byte[] data) throws InvalidQuizInputException {
        if (extension.equals("txt")) return validate(new String(data, StandardCharsets.UTF_8));
        if (!extension.equals("docx") && !extension.equals("pptx")) {
            throw new InvalidQuizInputException("Choose a PDF, DOCX, PPTX or TXT file.");
        }
        boolean word = extension.equals("docx");
        Slide[] slides = new Slide[16];
        int count = 0;
        int expanded = 0;
        int textLength = 0;
        int entryCount = 0;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (++entryCount > 3000) throw new InvalidQuizInputException("The Office document has too many parts.");
                String name = entry.getName();
                boolean target = word ? name.equals("word/document.xml") : name.matches("ppt/slides/slide[0-9]{1,6}\\.xml");
                if (!target) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = zip.read(buffer)) != -1) {
                        expanded += read;
                        if (expanded > PACKAGE_LIMIT) throw new InvalidQuizInputException("The Office document expands beyond 40 MB.");
                    }
                    continue;
                }
                byte[] xml = zip.readNBytes(XML_LIMIT + 1);
                expanded += xml.length;
                if (expanded > PACKAGE_LIMIT || xml.length > XML_LIMIT) {
                    throw new InvalidQuizInputException("The Office document contains too much content.");
                }
                String text = extractXml(xml, word);
                if (word) return validate(text);
                textLength += text.length();
                if (textLength > TEXT_LIMIT) throw new InvalidQuizInputException("The material has over 150,000 characters. Upload a shorter extract.");
                if (count == slides.length) slides = Arrays.copyOf(slides, slides.length * 2);
                slides[count++] = new Slide(Integer.parseInt(name.substring(16, name.length() - 4)), text);
            }
        } catch (IOException | XMLStreamException e) {
            throw new InvalidQuizInputException("This Office file could not be read. Save a fresh DOCX or PPTX and try again.");
        }
        Arrays.sort(slides, 0, count, Comparator.comparingInt(Slide::number));
        StringBuilder material = new StringBuilder();
        for (int i = 0; i < count; i++) {
            if (!slides[i].text().isBlank()) material.append("Slide ").append(slides[i].number())
                    .append('\n').append(slides[i].text()).append('\n');
        }
        return validate(material.toString());
    }

    private static String extractXml(byte[] xml, boolean word) throws XMLStreamException {
        XMLInputFactory factory = XMLInputFactory.newFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        XMLStreamReader reader = factory.createXMLStreamReader(new ByteArrayInputStream(xml));
        String namespace = word ? "wordprocessingml" : "drawingml";
        StringBuilder text = new StringBuilder();
        try {
            while (reader.hasNext()) {
                int type = reader.next();
                if (type != XMLStreamConstants.START_ELEMENT && type != XMLStreamConstants.END_ELEMENT) continue;
                String uri = reader.getNamespaceURI();
                if (uri == null || !uri.contains("/" + namespace + "/")) continue;
                String tag = reader.getLocalName();
                if (type == XMLStreamConstants.START_ELEMENT && tag.equals("t")) text.append(reader.getElementText());
                if (type == XMLStreamConstants.START_ELEMENT && (tag.equals("tab") || tag.equals("br"))) text.append(' ');
                if (type == XMLStreamConstants.END_ELEMENT && tag.equals("p")) text.append('\n');
            }
        } finally {
            reader.close();
        }
        return text.toString();
    }

    private static String validate(String text) throws InvalidQuizInputException {
        if (text.isBlank()) throw new InvalidQuizInputException("No readable text was found. Try a PDF or paste the text.");
        if (text.length() > TEXT_LIMIT) throw new InvalidQuizInputException("The material has over 150,000 characters. Upload a shorter extract.");
        return text.strip();
    }
}
