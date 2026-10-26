package android.content
import java.io.File
open class Context(root:File){val filesDir=File(root,"files").apply{mkdirs()};val cacheDir=File(root,"cache").apply{mkdirs()};val packageName="org.example.httpconsumer"}
