package android.os

import java.io.ByteArrayInputStream

class CancellationSignal {
  fun cancel() {}
}

class ParcelFileDescriptor : AutoCloseable {
  override fun close() {}

  class AutoCloseInputStream(fd: ParcelFileDescriptor) : ByteArrayInputStream(ByteArray(0))
}
