package org.foundation.qualification;

import android.system.Os;
import java.io.File;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.UUID;

/** Actual installed SDK file primitives only; never opens a Session store or key provider. */
public final class SessionIoBoundaryMain {
  private static final String APP = "org.foundation.debug.v3qualification.r1";
  private static final String PREFIX = "foundation-sdk-io-boundary-";

  private static Object invoke(Object target, String name, Class<?>[] types, Object... args)
      throws Throwable {
    Method method = target.getClass().getDeclaredMethod(name, types);
    method.setAccessible(true);
    try {
      return method.invoke(target, args);
    } catch (InvocationTargetException failure) {
      throw failure.getCause();
    }
  }

  private static void check(boolean condition) {
    if (!condition) throw new IllegalStateException("boundary assertion failed");
  }

  private static void test(File parent, String kind, int limit, boolean oversized) throws Throwable {
    File root = new File(parent, kind + (oversized ? "-overflow" : "-exact"));
    Os.mkdir(root.getPath(), 0700);
    Os.chmod(root.getPath(), 0700);
    root = root.getCanonicalFile();
    Object owner;
    String temporary, formal;
    if (kind.equals("sidecar")) {
      Class<?> sdk = Class.forName(
          "org.foundation.session.FoundationSessionCandidateEnrollmentSidecarsV1$AndroidFiles");
      owner = sdk.getDeclaredField("INSTANCE").get(null);
      temporary = ".candidate-key-intent.enc.part";
      formal = "candidate-key-intent.enc";
    } else {
      Class<?> sdk = Class.forName("org.foundation.session.FoundationSessionAttachV3$AndroidFiles");
      Constructor<?> constructor = sdk.getDeclaredConstructor(File.class, int.class);
      constructor.setAccessible(true);
      owner = constructor.newInstance(root, limit);
      String role = kind.equals("attach") ? "attach" : "business";
      temporary = ".foundation-session-" + role + "-" + UUID.randomUUID() + ".part";
      formal = "session-" + role + "-prepare.enc";
    }
    File source = new File(root, temporary), target = new File(root, formal);
    byte[] raw = new byte[limit + (oversized ? 1 : 0)];
    Arrays.fill(raw, (byte) 0x43);
    invoke(owner, "writeExclusiveSynced", new Class<?>[] {File.class, byte[].class}, source, raw);
    boolean rejected = false;
    try {
      invoke(owner, "publish", new Class<?>[] {File.class, File.class}, source, target);
    } catch (IllegalStateException expected) {
      rejected = true;
    }
    check(rejected == oversized);
    if (oversized) {
      check(source.isFile() && source.length() == raw.length && !target.exists());
      check(Arrays.equals(Files.readAllBytes(source.toPath()), raw));
    } else {
      check(!source.exists() && target.isFile() && target.length() == raw.length);
      check(Arrays.equals(Files.readAllBytes(target.toPath()), raw));
    }
    check((Os.lstat(root.getPath()).st_mode & 07777) == 0700);
    System.out.println("{\"case\":\"" + kind + (oversized ? "+1" : "=limit")
        + "\",\"limit\":" + limit + ",\"actualBytes\":" + raw.length
        + ",\"rejected\":" + rejected + ",\"passed\":true}");
    check(source.delete() || !source.exists());
    check(target.delete() || !target.exists());
    check(root.delete());
  }

  public static void main(String[] args) throws Throwable {
    check(args.length == 1);
    File cache = new File(args[0]).getCanonicalFile();
    check(cache.getPath().endsWith("/" + APP + "/cache"));
    check(Os.getuid() == Os.lstat(cache.getPath()).st_uid);
    File parent = new File(cache, PREFIX + UUID.randomUUID());
    Os.mkdir(parent.getPath(), 0700);
    Os.chmod(parent.getPath(), 0700);
    try {
      test(parent, "sidecar", 65536, false);
      test(parent, "sidecar", 65536, true);
      test(parent, "attach", 2097152, false);
      test(parent, "attach", 2097152, true);
      test(parent, "business", 4194304, false);
      test(parent, "business", 4194304, true);
      check(parent.delete());
      System.out.println("{\"suite\":\"installed-sdk-native-file-bounds\",\"passed\":6,\"sourceOrKeysTouched\":false}");
    } catch (Throwable failure) {
      // Retain only this dedicated cache root on failure for inspection.
      throw failure;
    }
  }
}
