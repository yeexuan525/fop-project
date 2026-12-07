package fop;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.InflaterInputStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamReader;

/** Validates uploaded learning files and extracts readable DOCX and PPTX text. */
final class LearningMaterial {
    static final int FILE_LIMIT = 10 * 1024 * 1024;
    static final int TEXT_LIMIT = 150_000;
    private static final int XML_LIMIT = 2 * 1024 * 1024;
    private static final int PACKAGE_LIMIT = 40 * 1024 * 1024;
    private static final int ENTRY_LIMIT = 3000;
    private static final String P = "http://schemas.openxmlformats.org/presentationml/2006/main";
    private static final String A = "http://schemas.openxmlformats.org/drawingml/2006/main";
    private static final String W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static final String R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static final String C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
    private static final String D = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
    private static final String PR = "http://schemas.openxmlformats.org/package/2006/relationships";
    private static final String STRICT = "http://purl.oclc.org/ooxml/";

    private record Part(String name, byte[] xml) {}
    private record Relationship(String id, String type, String target, boolean external) {}
    private record Reference(String id, String type) {}

    static boolean isPdf(byte[] data) {
        return data.length >= 5 && new String(data, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-");
    }

    /** Reads supported text or Office material while enforcing upload limits. */
    static String readText(String extension, byte[] data) throws InvalidQuizInputException {
        if (extension.equals("ppt")) {
            throw new InvalidQuizInputException("This PPT file was saved, but its older format cannot be read for AI quizzes. Open it in PowerPoint and save it as .pptx to use quiz generation.");
        }
        if (data.length > FILE_LIMIT) throw new InvalidQuizInputException("The file exceeds the 10 MB upload limit.");
        if (extension.equals("txt")) return validate(new String(data, StandardCharsets.UTF_8));
        if (extension.equals("pdf")) {
            if (!isPdf(data)) throw new InvalidQuizInputException("This file does not have a valid PDF header.");
            return readPdfText(data);
        }
        if (!extension.equals("docx") && !extension.equals("pptx")) {
            throw new InvalidQuizInputException("Choose a PDF, DOCX, PPTX or TXT file.");
        }
        boolean word = extension.equals("docx");
        try {
            Part[] parts = readPackage(data, word);
            if (word) return validate(extractXml(requiredPart(parts, "word/document.xml").xml(), true, false, "document"));
            String[] slideIds = slideIds(requiredPart(parts, "ppt/presentation.xml").xml());
            Relationship[] relationships = relationships(parts, "ppt/presentation.xml", true);
            StringBuilder material = new StringBuilder();
            String[] usedSlides = new String[slideIds.length];
            boolean[] usedLinkedParts = new boolean[parts.length];
            for (int i = 0; i < slideIds.length; i++) {
                String path = referencedTarget(relationships, slideIds[i], "slide");
                for (int j = 0; j < i; j++) {
                    if (path.equals(usedSlides[j])) throw invalidPackage("The presentation references the same slide more than once.");
                }
                usedSlides[i] = path;
                Part slide = requiredPart(parts, path);
                StringBuilder text = new StringBuilder(extractXml(slide.xml(), false, false, "sld"));
                appendLinked(parts, slide, text, usedLinkedParts, 0);
                if (!text.toString().isBlank()) append(material, "Slide " + (i + 1) + "\n" + text.toString().strip() + "\n");
            }
            if (material.toString().isBlank()) {
                throw new InvalidQuizInputException("This presentation has no selectable text in its slides, speaker notes, or linked diagrams/charts. It may contain only images. Upload a text-based PDF or paste the text; image text is not extracted.");
            }
            return validate(material.toString());
        } catch (IOException e) {
            throw new InvalidQuizInputException("This Office ZIP package is corrupt or truncated. Save a fresh DOCX or PPTX and try again.");
        } catch (XMLStreamException e) {
            throw new InvalidQuizInputException("This Office file contains invalid or unsafe XML. Save a fresh DOCX or PPTX and try again.");
        }
    }

    private static Part[] readPackage(byte[] data, boolean word) throws IOException, InvalidQuizInputException {
        int expectedEntries = validateZip(data);
        Part[] parts = new Part[16];
        String[] names = new String[16];
        int count = 0;
        int entryCount = 0;
        int expanded = 0;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (entryCount == ENTRY_LIMIT) throw new InvalidQuizInputException("The Office document has too many parts (maximum 3000).");
                String name = entry.getName();
                validateEntryPath(name);
                for (int i = 0; i < entryCount; i++) {
                    if (names[i].equals(name)) throw invalidPackage("Duplicate ZIP part: " + name);
                }
                if (entryCount == names.length) names = Arrays.copyOf(names, names.length * 2);
                names[entryCount++] = name;
                boolean relevant = !entry.isDirectory() && (word ? name.equals("word/document.xml")
                        : name.startsWith("ppt/") && (name.endsWith(".xml") || name.endsWith(".rels")));
                ByteArrayOutputStream xml = relevant ? new ByteArrayOutputStream() : null;
                int read;
                while ((read = zip.read(buffer)) != -1) {
                    expanded += read;
                    if (expanded > PACKAGE_LIMIT) throw new InvalidQuizInputException("The Office document expands beyond 40 MB.");
                    if (relevant) {
                        if (xml.size() + read > XML_LIMIT) throw new InvalidQuizInputException("An Office XML part exceeds the 2 MB limit: " + name);
                        xml.write(buffer, 0, read);
                    }
                }
                if (relevant) {
                    if (count == parts.length) parts = Arrays.copyOf(parts, parts.length * 2);
                    parts[count++] = new Part(name, xml.toByteArray());
                }
            }
        }
        if (entryCount != expectedEntries) throw invalidPackage("The ZIP directory does not match its entries.");
        return Arrays.copyOf(parts, count);
    }

    private static int validateZip(byte[] data) throws InvalidQuizInputException {
        if (data.length >= 8 && u32(data, 0) == 0xE011CFD0L && u32(data, 4) == 0xE11AB1A1L) {
            throw new InvalidQuizInputException("This is an encrypted or legacy Office file, not a readable DOCX/PPTX package. Remove password encryption and save as DOCX/PPTX; convert legacy .ppt files to PPTX or PDF.");
        }
        if (data.length < 4 || (u32(data, 0) != 0x04034B50L && u32(data, 0) != 0x06054B50L)) {
            throw new InvalidQuizInputException("This file is not a DOCX/PPTX ZIP package. Check its format and save it as DOCX or PPTX; renaming the extension is not enough.");
        }
        if (u32(data, 0) == 0x04034B50L && data.length >= 8 && (u16(data, 6) & 0x41) != 0) throw encryptedZip();
        int end = -1;
        for (int i = data.length - 22; i >= Math.max(0, data.length - 22 - 65535); i--) {
            if (u32(data, i) == 0x06054B50L && i + 22 + u16(data, i + 20) == data.length) {
                end = i;
                break;
            }
        }
        if (end < 0) throw invalidPackage("The ZIP directory is missing or truncated.");
        int entries = u16(data, end + 10);
        if (entries > ENTRY_LIMIT) throw new InvalidQuizInputException("The Office document has too many parts (maximum 3000).");
        if (u16(data, end + 4) != 0 || u16(data, end + 6) != 0 || u16(data, end + 8) != entries) {
            throw invalidPackage("Multi-volume ZIP packages are not supported.");
        }
        long directory = u32(data, end + 16);
        long size = u32(data, end + 12);
        if (directory + size != end) throw invalidPackage("The ZIP directory has invalid bounds.");
        int cursor = (int) directory;
        for (int i = 0; i < entries; i++) {
            if (cursor < 0 || cursor + 46 > end || u32(data, cursor) != 0x02014B50L) throw invalidPackage("The ZIP directory is corrupt.");
            if ((u16(data, cursor + 8) & 0x41) != 0) throw encryptedZip();
            long local = u32(data, cursor + 42);
            if (local + 30 > directory || u32(data, (int) local) != 0x04034B50L) throw invalidPackage("A ZIP entry header is corrupt.");
            if ((u16(data, (int) local + 6) & 0x41) != 0) throw encryptedZip();
            int nameLength = u16(data, cursor + 28);
            int localNameLength = u16(data, (int) local + 26);
            long content = local + 30 + localNameLength + u16(data, (int) local + 28);
            if (nameLength != localNameLength || content + u32(data, cursor + 20) > directory
                    || cursor + 46 + nameLength > end || u16(data, cursor + 34) != 0) throw invalidPackage("A ZIP entry has invalid bounds.");
            for (int j = 0; j < nameLength; j++) {
                if (data[cursor + 46 + j] != data[(int) local + 30 + j]) throw invalidPackage("A ZIP entry name does not match its directory.");
            }
            cursor += 46 + nameLength + u16(data, cursor + 30) + u16(data, cursor + 32);
        }
        if (cursor != end) throw invalidPackage("The ZIP directory is corrupt.");
        return entries;
    }

    private static int u16(byte[] data, int offset) {
        return (data[offset] & 255) | ((data[offset + 1] & 255) << 8);
    }

    private static long u32(byte[] data, int offset) {
        return (long) u16(data, offset) | ((long) u16(data, offset + 2) << 16);
    }

    private static InvalidQuizInputException encryptedZip() {
        return new InvalidQuizInputException("This Office ZIP package is encrypted. Remove password encryption, save a fresh DOCX/PPTX, and upload it again.");
    }

    private static InvalidQuizInputException invalidPackage(String detail) {
        return new InvalidQuizInputException("Invalid Office package: " + detail + " Save a fresh DOCX or PPTX and try again.");
    }

    private static void validateEntryPath(String name) throws InvalidQuizInputException {
        if (name.isEmpty() || name.startsWith("/") || name.indexOf('\\') >= 0 || name.indexOf(':') >= 0 || name.indexOf('\0') >= 0) {
            throw invalidPackage("Unsafe ZIP part path.");
        }
        for (String segment : name.split("/", -1)) {
            if (segment.equals("..") || segment.equals(".")) throw invalidPackage("Unsafe ZIP part path.");
        }
    }

    private static Part requiredPart(Part[] parts, String name) throws InvalidQuizInputException {
        for (Part part : parts) if (part.name().equals(name)) return part;
        throw invalidPackage("Missing required part: " + name);
    }

    private static boolean namespace(String actual, String transitional, String strictSuffix) {
        return transitional.equals(actual) || (STRICT + strictSuffix).equals(actual);
    }

    private static XMLStreamReader xmlReader(byte[] xml) throws XMLStreamException {
        XMLInputFactory factory = XMLInputFactory.newFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        factory.setXMLResolver((publicId, systemId, baseUri, namespace) -> {
            throw new XMLStreamException("External XML resources are not allowed.");
        });
        return factory.createXMLStreamReader(new ByteArrayInputStream(xml));
    }

    private static int next(XMLStreamReader reader) throws XMLStreamException {
        int event = reader.next();
        if (event == XMLStreamConstants.DTD || event == XMLStreamConstants.ENTITY_REFERENCE) {
            throw new XMLStreamException("DTD and entity references are not allowed.");
        }
        return event;
    }

    private static String relationshipId(XMLStreamReader reader, String attribute) {
        String id = reader.getAttributeValue(R, attribute);
        return id != null ? id : reader.getAttributeValue(STRICT + "officeDocument/relationships", attribute);
    }

    private static String[] slideIds(byte[] xml) throws XMLStreamException, InvalidQuizInputException {
        String[] ids = new String[16];
        int count = 0;
        int depth = 0;
        int listDepth = -1;
        boolean root = false;
        XMLStreamReader reader = xmlReader(xml);
        try {
            while (reader.hasNext()) {
                int event = next(reader);
                if (event == XMLStreamConstants.START_ELEMENT) {
                    depth++;
                    boolean p = namespace(reader.getNamespaceURI(), P, "presentationml/main");
                    String tag = reader.getLocalName();
                    if (!root) {
                        if (!p || !tag.equals("presentation")) throw invalidPackage("ppt/presentation.xml is not a presentation.");
                        root = true;
                    } else if (p && tag.equals("sldIdLst") && depth == 2) {
                        listDepth = depth;
                    } else if (p && tag.equals("sldId") && depth == listDepth + 1 && listDepth > 0) {
                        String id = relationshipId(reader, "id");
                        if (id == null || id.isBlank()) throw invalidPackage("A slide is missing its relationship ID.");
                        if (count == ids.length) ids = Arrays.copyOf(ids, ids.length * 2);
                        ids[count++] = id;
                    }
                } else if (event == XMLStreamConstants.END_ELEMENT) {
                    if (depth == listDepth) listDepth = -1;
                    depth--;
                }
            }
        } finally {
            reader.close();
        }
        if (!root) throw invalidPackage("The presentation XML is empty.");
        return Arrays.copyOf(ids, count);
    }

    private static Relationship[] relationships(Part[] parts, String source, boolean required)
            throws XMLStreamException, InvalidQuizInputException {
        int slash = source.lastIndexOf('/');
        String path = source.substring(0, slash + 1) + "_rels/" + source.substring(slash + 1) + ".rels";
        Part part = null;
        for (Part candidate : parts) if (candidate.name().equals(path)) part = candidate;
        if (part == null) {
            if (required) throw invalidPackage("Missing required part: " + path);
            return new Relationship[0];
        }
        Relationship[] result = new Relationship[16];
        int count = 0;
        int depth = 0;
        boolean root = false;
        XMLStreamReader reader = xmlReader(part.xml());
        try {
            while (reader.hasNext()) {
                int event = next(reader);
                if (event == XMLStreamConstants.END_ELEMENT) depth--;
                if (event != XMLStreamConstants.START_ELEMENT) continue;
                depth++;
                boolean rel = namespace(reader.getNamespaceURI(), PR, "package/relationships");
                if (!root) {
                    if (!rel || !reader.getLocalName().equals("Relationships")) throw invalidPackage("Invalid relationships XML: " + path);
                    root = true;
                    continue;
                }
                if (depth != 2 || !rel || !reader.getLocalName().equals("Relationship")) continue;
                String id = reader.getAttributeValue(null, "Id");
                String type = reader.getAttributeValue(null, "Type");
                String target = reader.getAttributeValue(null, "Target");
                String mode = reader.getAttributeValue(null, "TargetMode");
                if (id == null || id.isBlank() || type == null || target == null || target.isBlank()
                        || (mode != null && !mode.equals("External") && !mode.equals("Internal"))) {
                    throw invalidPackage("Invalid relationship in " + path);
                }
                for (int i = 0; i < count; i++) if (result[i].id().equals(id)) throw invalidPackage("Duplicate relationship ID in " + path);
                boolean external = "External".equals(mode);
                if (!external) target = resolveTarget(source, target);
                if (count == result.length) result = Arrays.copyOf(result, result.length * 2);
                result[count++] = new Relationship(id, type, target, external);
            }
        } finally {
            reader.close();
        }
        if (!root) throw invalidPackage("Empty relationships XML: " + path);
        return Arrays.copyOf(result, count);
    }

    private static String resolveTarget(String source, String target) throws InvalidQuizInputException {
        try {
            URI uri = new URI(target);
            if (uri.isAbsolute() || uri.getRawAuthority() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
                throw invalidPackage("An internal relationship has an unsafe or external target.");
            }
            String path = uri.getPath();
            if (path == null || path.isEmpty() || path.indexOf('\\') >= 0 || path.indexOf(':') >= 0 || path.indexOf('\0') >= 0) {
                throw invalidPackage("Unsafe relationship target.");
            }
            String combined = path.startsWith("/") ? path.substring(1) : source.substring(0, source.lastIndexOf('/') + 1) + path;
            String[] segments = combined.split("/", -1);
            String[] normalized = new String[segments.length];
            int count = 0;
            for (String segment : segments) {
                if (segment.equals("..")) {
                    if (count == 0) throw invalidPackage("A relationship target escapes the package.");
                    count--;
                } else if (!segment.equals(".") && !segment.isEmpty()) normalized[count++] = segment;
            }
            if (count == 0 || path.endsWith("/")) throw invalidPackage("A relationship target is not a file.");
            return String.join("/", Arrays.copyOf(normalized, count));
        } catch (URISyntaxException e) {
            throw invalidPackage("Malformed relationship target.");
        }
    }

    private static boolean relationshipType(String actual, String type) {
        return (R + "/" + type).equals(actual) || (STRICT + "officeDocument/relationships/" + type).equals(actual)
                || (type.equals("diagramDrawing") && "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing".equals(actual));
    }

    private static String referencedTarget(Relationship[] relationships, String id, String type) throws InvalidQuizInputException {
        for (Relationship relationship : relationships) {
            if (!relationship.id().equals(id)) continue;
            if (relationship.external()) throw invalidPackage("A referenced " + type + " has an external target; only internal Office parts are supported.");
            if (!relationshipType(relationship.type(), type)) throw invalidPackage("A referenced " + type + " has the wrong relationship type.");
            return relationship.target();
        }
        throw invalidPackage("Missing " + type + " relationship: " + id);
    }

    private static Reference[] references(byte[] xml) throws XMLStreamException {
        Reference[] result = new Reference[8];
        int count = 0;
        XMLStreamReader reader = xmlReader(xml);
        try {
            while (reader.hasNext()) {
                if (next(reader) != XMLStreamConstants.START_ELEMENT) continue;
                String id = null;
                String type = null;
                if (namespace(reader.getNamespaceURI(), C, "drawingml/chart") && reader.getLocalName().equals("chart")) {
                    id = relationshipId(reader, "id");
                    type = "chart";
                } else if (namespace(reader.getNamespaceURI(), D, "drawingml/diagram") && reader.getLocalName().equals("relIds")) {
                    id = relationshipId(reader, "dm");
                    type = "diagramData";
                }
                if (type != null && id != null) {
                    if (count == result.length) result = Arrays.copyOf(result, result.length * 2);
                    result[count++] = new Reference(id, type);
                }
            }
        } finally {
            reader.close();
        }
        return Arrays.copyOf(result, count);
    }

    private static void appendLinked(Part[] parts, Part source, StringBuilder text, boolean[] used, int depth)
            throws XMLStreamException, InvalidQuizInputException {
        if (depth > 16) throw invalidPackage("Linked Office parts are nested too deeply.");
        Relationship[] rels = relationships(parts, source.name(), false);
        Reference[] refs = references(source.xml());
        for (Reference ref : refs) {
            appendLinkedPart(parts, referencedTarget(rels, ref.id(), ref.type()), ref.type(), text, used, depth);
        }
        for (Relationship rel : rels) {
            String type = relationshipType(rel.type(), "notesSlide") ? "notesSlide"
                    : relationshipType(rel.type(), "diagramDrawing") ? "diagramDrawing" : null;
            if (type != null) appendLinkedPart(parts, referencedTarget(rels, rel.id(), type), type, text, used, depth);
        }
    }

    private static void appendLinkedPart(Part[] parts, String target, String type, StringBuilder text, boolean[] used, int depth)
            throws XMLStreamException, InvalidQuizInputException {
        Part part = requiredPart(parts, target);
        int index = 0;
        while (parts[index] != part) index++;
        if (used[index]) return;
        used[index] = true;
        boolean notes = type.equals("notesSlide");
        String linked = extractXml(part.xml(), false, notes, notes ? "notes" : null).strip();
        if (!linked.isBlank() && !text.toString().replaceAll("\\s+", " ").contains(linked.replaceAll("\\s+", " "))) {
            append(text, (notes ? "\nSpeaker notes:\n" : "\n") + linked + "\n");
        }
        appendLinked(parts, part, text, used, depth + 1);
    }

    private static String extractXml(byte[] xml, boolean word, boolean notes, String rootName)
            throws XMLStreamException, InvalidQuizInputException {
        XMLStreamReader reader = xmlReader(xml);
        StringBuilder text = new StringBuilder();
        StringBuilder shape = null;
        String[] chartValues = new String[16];
        int valueCount = 0;
        int depth = 0;
        int shapeDepth = -1;
        int cacheDepth = -1;
        boolean slideNumber = false;
        boolean root = false;
        try {
            while (reader.hasNext()) {
                int event = next(reader);
                if (event != XMLStreamConstants.START_ELEMENT && event != XMLStreamConstants.END_ELEMENT) continue;
                String uri = reader.getNamespaceURI();
                String tag = reader.getLocalName();
                boolean p = namespace(uri, P, "presentationml/main");
                boolean main = word ? namespace(uri, W, "wordprocessingml/main") : namespace(uri, A, "drawingml/main");
                boolean chart = !word && namespace(uri, C, "drawingml/chart");
                if (event == XMLStreamConstants.START_ELEMENT) {
                    depth++;
                    if (!root) {
                        if (rootName != null && (!tag.equals(rootName) || !(word ? main : p))) throw invalidPackage("An Office XML part has an unexpected root element.");
                        root = true;
                    }
                    if (notes && p && tag.equals("sp")) {
                        shape = new StringBuilder();
                        shapeDepth = depth;
                        slideNumber = false;
                    }
                    if (shape != null && p && tag.equals("ph") && "sldNum".equals(reader.getAttributeValue(null, "type"))) slideNumber = true;
                    if (chart && (tag.equals("strCache") || tag.equals("strLit"))) cacheDepth = depth;
                    StringBuilder output = shape == null ? text : shape;
                    if (main && tag.equals("t")) {
                        append(output, reader.getElementText());
                        depth--;
                    } else if (main && (tag.equals("tab") || tag.equals("br"))) {
                        append(output, " ");
                    } else if (chart && tag.equals("v") && cacheDepth > 0) {
                        String value = reader.getElementText();
                        depth--;
                        boolean duplicate = false;
                        for (int i = 0; i < valueCount; i++) if (chartValues[i].equals(value)) duplicate = true;
                        if (!duplicate && !value.isBlank()) {
                            if (valueCount == chartValues.length) chartValues = Arrays.copyOf(chartValues, chartValues.length * 2);
                            chartValues[valueCount++] = value;
                            append(output, value + "\n");
                        }
                    }
                } else {
                    if (main && tag.equals("p")) append(shape == null ? text : shape, "\n");
                    if (depth == shapeDepth) {
                        if (!slideNumber) append(text, shape.toString());
                        shape = null;
                        shapeDepth = -1;
                    }
                    if (depth == cacheDepth) cacheDepth = -1;
                    depth--;
                }
            }
        } finally {
            reader.close();
        }
        if (!root) throw invalidPackage("An Office XML part is empty.");
        return text.toString();
    }

    private static void append(StringBuilder text, String value) throws InvalidQuizInputException {
        if (text.length() + value.length() > TEXT_LIMIT) throw new InvalidQuizInputException("The material has over 150,000 characters. Upload a shorter extract.");
        text.append(value);
    }

    private static String validate(String text) throws InvalidQuizInputException {
        if (text.isBlank()) throw new InvalidQuizInputException("No readable text was found. Try a text-based PDF or paste the text.");
        if (text.length() > TEXT_LIMIT) throw new InvalidQuizInputException("The material has over 150,000 characters. Upload a shorter extract.");
        return text.strip();
    }

    /** Extracts selectable text from common PDF content streams for topic search. */
    private static String readPdfText(byte[] data) throws InvalidQuizInputException {
        String source = new String(data, StandardCharsets.ISO_8859_1);
        StringBuilder text = new StringBuilder();
        int cursor = 0;
        int decodedBytes = 0;
        while (cursor < source.length() && text.length() < TEXT_LIMIT) {
            int streamAt = source.indexOf("stream", cursor);
            if (streamAt < 0) {
                appendPdfText(source.substring(cursor), text);
                break;
            }
            appendPdfText(source.substring(cursor, streamAt), text);
            int bodyAt = streamAt + 6;
            if (bodyAt < source.length() && source.charAt(bodyAt) == '\r') bodyAt++;
            if (bodyAt < source.length() && source.charAt(bodyAt) == '\n') bodyAt++;
            int endAt = source.indexOf("endstream", bodyAt);
            if (endAt < 0) break;
            int bodyEnd = endAt;
            while (bodyEnd > bodyAt && (source.charAt(bodyEnd - 1) == '\r' || source.charAt(bodyEnd - 1) == '\n')) bodyEnd--;
            String dictionary = source.substring(Math.max(0, source.lastIndexOf("<<", streamAt)), streamAt);
            byte[] stream = Arrays.copyOfRange(data, bodyAt, bodyEnd);
            if (dictionary.contains("/FlateDecode") && !dictionary.contains("/Subtype /Image")
                    && decodedBytes < 16 * 1024 * 1024) {
                try (InputStream inflater = new InflaterInputStream(new ByteArrayInputStream(stream));
                        ByteArrayOutputStream decoded = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[4096];
                    int count;
                    while ((count = inflater.read(buffer)) != -1) {
                        if (decoded.size() + count > 8 * 1024 * 1024
                                || decodedBytes + decoded.size() + count > 16 * 1024 * 1024) break;
                        decoded.write(buffer, 0, count);
                    }
                    decodedBytes += decoded.size();
                    appendPdfText(decoded.toString(StandardCharsets.ISO_8859_1), text);
                } catch (IOException ignored) {
                    // Skip unreadable/compressed image streams and keep searching other pages.
                }
            } else {
                appendPdfText(new String(stream, StandardCharsets.ISO_8859_1), text);
            }
            cursor = endAt + "endstream".length();
        }
        return validate(text.toString());
    }

    private static void appendPdfText(String source, StringBuilder output) throws InvalidQuizInputException {
        Pattern literal = Pattern.compile("\\(((?:\\\\.|[^\\\\)])*)\\)\\s*Tj", Pattern.DOTALL);
        Matcher direct = literal.matcher(source);
        while (direct.find() && output.length() < TEXT_LIMIT) append(output, unescapePdfLiteral(direct.group(1)) + " ");

        Pattern array = Pattern.compile("\\[((?:[^\\]]|\\\\\\])*)\\]\\s*TJ", Pattern.DOTALL);
        Matcher arrays = array.matcher(source);
        Pattern value = Pattern.compile("\\(((?:\\\\.|[^\\\\)])*)\\)|<([0-9A-Fa-f\\s]{4,})>");
        while (arrays.find() && output.length() < TEXT_LIMIT) {
            Matcher values = value.matcher(arrays.group(1));
            while (values.find() && output.length() < TEXT_LIMIT) {
                String content = values.group(1) != null ? unescapePdfLiteral(values.group(1)) : decodePdfHex(values.group(2));
                append(output, content);
            }
            append(output, " ");
        }

        Pattern hex = Pattern.compile("<([0-9A-Fa-f\\s]{4,})>\\s*Tj");
        Matcher hexStrings = hex.matcher(source);
        while (hexStrings.find() && output.length() < TEXT_LIMIT) append(output, decodePdfHex(hexStrings.group(1)) + " ");
    }

    private static String unescapePdfLiteral(String literal) {
        StringBuilder result = new StringBuilder(literal.length());
        for (int i = 0; i < literal.length(); i++) {
            char current = literal.charAt(i);
            if (current != '\\' || i + 1 >= literal.length()) { result.append(current); continue; }
            char escaped = literal.charAt(++i);
            switch (escaped) {
                case 'n' -> result.append('\n');
                case 'r' -> result.append('\r');
                case 't' -> result.append('\t');
                case 'b' -> result.append('\b');
                case 'f' -> result.append('\f');
                case '\n' -> { }
                case '\r' -> { if (i + 1 < literal.length() && literal.charAt(i + 1) == '\n') i++; }
                default -> {
                    if (escaped >= '0' && escaped <= '7') {
                        int value = escaped - '0';
                        for (int digits = 1; digits < 3 && i + 1 < literal.length()
                                && literal.charAt(i + 1) >= '0' && literal.charAt(i + 1) <= '7'; digits++) value = value * 8 + literal.charAt(++i) - '0';
                        result.append((char) (value & 0xff));
                    } else result.append(escaped);
                }
            }
        }
        return result.toString();
    }

    private static String decodePdfHex(String hex) {
        String digits = hex.replaceAll("\\s", "");
        if ((digits.length() & 1) != 0) digits += "0";
        byte[] bytes = new byte[digits.length() / 2];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(digits.substring(i * 2, i * 2 + 2), 16);
        if (bytes.length > 1 && (bytes[0] & 0xff) == 0xfe && (bytes[1] & 0xff) == 0xff) {
            return new String(bytes, 2, bytes.length - 2, StandardCharsets.UTF_16BE);
        }
        return new String(bytes, StandardCharsets.ISO_8859_1);
    }
}
