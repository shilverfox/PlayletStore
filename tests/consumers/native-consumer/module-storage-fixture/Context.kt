package android.content
import java.io.File
/** Explicit Android Context type port. It supplies only OS-selected fixture bases. */
open class Context(val filesDir: File, val noBackupFilesDir: File)
