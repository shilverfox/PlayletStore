package android.content
open class Context(val noBackupFilesDir: java.io.File, val packageName: String = "org.example.nativebootconsumer") {
  val applicationContext: Context get() = this
}
