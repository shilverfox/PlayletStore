#include <jni.h>
#include <cerrno>
#include <cstdio>
#include <fcntl.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1U << 0)
#endif

/** Atomic, same-filesystem no-overwrite move. No link/copy/replace fallback. */
extern "C" JNIEXPORT void JNICALL
Java_org_foundation_storage_FoundationFileTransactions_moveNoReplace(
    JNIEnv* env, jclass, jstring source, jstring destination) {
  if (source == nullptr || destination == nullptr) {
    env->ThrowNew(env->FindClass("java/lang/IllegalArgumentException"), "Missing atomic rename path");
    return;
  }
  const char* from = env->GetStringUTFChars(source, nullptr);
  if (from == nullptr) return;
  const char* to = env->GetStringUTFChars(destination, nullptr);
  if (to == nullptr) { env->ReleaseStringUTFChars(source, from); return; }
  long result;
#if defined(SYS_renameat2)
  result = syscall(SYS_renameat2, AT_FDCWD, from, AT_FDCWD, to, RENAME_NOREPLACE);
#elif defined(__NR_renameat2)
  result = syscall(__NR_renameat2, AT_FDCWD, from, AT_FDCWD, to, RENAME_NOREPLACE);
#else
  errno = ENOSYS;
  result = -1;
#endif
  const int failure = errno;
  env->ReleaseStringUTFChars(source, from);
  env->ReleaseStringUTFChars(destination, to);
  if (result != 0) {
    char message[128];
    const char* category = failure == ENOSYS || failure == EINVAL || failure == EOPNOTSUPP
        ? "unsupported" : failure == EEXIST ? "destination-exists" : failure == EXDEV
        ? "cross-filesystem" : "failed";
    std::snprintf(message, sizeof(message), "Atomic no-replace rename %s errno=%d", category, failure);
    env->ThrowNew(env->FindClass("java/io/IOException"), message);
  }
}
