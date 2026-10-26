#include <jni.h>
#include <sys/stat.h>
#include <unistd.h>

JNIEXPORT jlongArray JNICALL Java_android_system_Os_descriptor(JNIEnv *env, jobject owner, jobject descriptor) {
  jclass type = (*env)->GetObjectClass(env, descriptor);
  jfieldID field = (*env)->GetFieldID(env, type, "fd", "I");
  if (!field) return NULL;
  jint fd = (*env)->GetIntField(env, descriptor, field);
  struct stat info;
  if (fstat(fd, &info)) {
    (*env)->ThrowNew(env, (*env)->FindClass(env, "java/io/IOException"), "Actual POSIX fstat failed");
    return NULL;
  }
  jlong values[] = {info.st_dev, info.st_ino, info.st_uid, info.st_gid, info.st_mode};
  jlongArray result = (*env)->NewLongArray(env, 5);
  (*env)->SetLongArrayRegion(env, result, 0, 5, values);
  return result;
}
JNIEXPORT jint JNICALL Java_android_system_Os_user(JNIEnv *env, jobject owner) { return getuid(); }
