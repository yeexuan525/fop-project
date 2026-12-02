package fop;

/** Reports invalid account, material, question, or quiz input to the caller. */
public class InvalidQuizInputException extends Exception {
    /** Creates a validation error with a message the user can correct. */
    public InvalidQuizInputException(String message) {
        super(message);
    }
}
