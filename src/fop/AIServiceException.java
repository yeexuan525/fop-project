package fop;


/** Signals a missing AI configuration, network failure, or unusable AI response. */
public class AIServiceException extends Exception {
    /** Creates an AI service error with a message suitable for fallback handling. */
    public AIServiceException(String message) {
        super(message);
    }
}
