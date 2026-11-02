#include <jni.h>
#include <signal.h>

__attribute__((noinline)) static void foundation_diagnostics_probe_fault(void) {
    /* A real, probe-only NDK process fault. No SDK signal handler is installed. */
    raise(SIGSEGV);
}
JNIEXPORT void JNICALL
Java_org_foundation_diagnostics_probe_r1_MainActivity_crashNative(JNIEnv *env, jobject self) {
    (void)env;
    (void)self;
    foundation_diagnostics_probe_fault();
}
