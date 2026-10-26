package android.os
object Process {
  fun myUid(): Int = (java.nio.file.Files.getAttribute(java.nio.file.Path.of(System.getProperty("user.home")), "unix:uid") as Number).toInt()
}
