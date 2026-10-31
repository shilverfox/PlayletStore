package org.foundation.qualification;

import android.content.Context;
import android.os.SystemClock;
import android.system.Os;
import java.io.File;
import java.io.RandomAccessFile;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.nio.channels.FileLock;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.Security;
import org.json.JSONArray;
import org.json.JSONObject;

/** Reads one existing ciphertext under real OS locks; plaintext stays in process memory. */
public final class SessionSourceProfileMain {
  private static final String APP = "org.foundation.debug.v3qualification.r1";
  private static final String INSTALLATION = "ff7ca66e-985d-42d2-8b57-33d311f61b0f";
  private static String phase = "context";
  private static double captureMs = -1, payloadPrefixMs = -1;
  private static int cipherBytes;
  private static String sourceHashBefore = "", sourceHashAfter = "";

  private static double ms(long start) {
    return (SystemClock.elapsedRealtimeNanos() - start) / 1000000.0;
  }

  private static Object call(Object target, String method, Class<?>[] types, Object... args)
      throws Exception {
    Method m = target.getClass().getDeclaredMethod(method, types);
    m.setAccessible(true);
    return m.invoke(target, args);
  }

  private static String hash(byte[] bytes) throws Exception {
    StringBuilder result = new StringBuilder();
    for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) {
      result.append(Character.forDigit((b >>> 4) & 15, 16));
      result.append(Character.forDigit(b & 15, 16));
    }
    return result.toString();
  }

  private static FileLock lock(RandomAccessFile file) throws Exception {
    long start = SystemClock.elapsedRealtime();
    while (true) {
      FileLock result = file.getChannel().tryLock(0, Long.MAX_VALUE, true);
      if (result != null) return result;
      if (SystemClock.elapsedRealtime() - start > 3000) {
        throw new IllegalStateException("existing lock unavailable");
      }
      Thread.sleep(10);
    }
  }

  public static void main(String[] args) {
    try {
      profile(args);
    } catch (Throwable failure) {
      // Exception messages and nested causes may contain protected paths/values.
      Throwable root = failure;
      while (root instanceof java.lang.reflect.InvocationTargetException
          && root.getCause() != null) root = root.getCause();
      StringBuilder frames = new StringBuilder();
      for (int i = 0; i < Math.min(root.getStackTrace().length, 8); i++) {
        StackTraceElement frame = root.getStackTrace()[i];
        if (i != 0) frames.append(',');
        frames.append('"').append(frame.getClassName()).append('.')
            .append(frame.getMethodName()).append(':').append(frame.getLineNumber()).append('"');
      }
      System.out.println("{\"kind\":\"source-profile-blocked\",\"phase\":\"" + phase
          + "\",\"errorClass\":\"" + root.getClass().getSimpleName()
          + "\",\"frames\":[" + frames + "],\"captureMs\":" + captureMs
          + ",\"payloadPrefixBeforeRejectionMs\":" + payloadPrefixMs
          + ",\"cipherBytes\":" + cipherBytes
          + ",\"cipherSha256Before\":\"" + sourceHashBefore
          + "\",\"cipherSha256After\":\"" + sourceHashAfter + "\"}");
      System.exit(2);
    }
  }

  private static void profile(String[] args) throws Exception {
    if (args.length != 0 || Os.getuid() != 10144) throw new IllegalArgumentException();
    File base = new File("/data/user/0/" + APP + "/no_backup").getCanonicalFile();
    File session = new File(base, "foundation-session-v2");
    File state = new File(session, "state.enc");
    File bootLock = new File(base, "foundation-boot/state.lock");
    File sessionLock = new File(session, "state.lock");
    if (!base.isDirectory() || !session.isDirectory() || !state.isFile()
        || !bootLock.isFile() || !sessionLock.isFile()
        || Os.lstat(state.getPath()).st_uid != Os.getuid()) {
      throw new IllegalStateException();
    }
    Class<?> thread = Class.forName("android.app.ActivityThread");
    // The observed Handler constructor rejects a thread with no Looper.
    // Use Android's normal Looper entry, without launching any Application.
    if (android.os.Looper.myLooper() == null) android.os.Looper.prepareMainLooper();
    phase = "activity-thread-system-main";
    Object activityThread = thread.getDeclaredMethod("systemMain").invoke(null);
    phase = "real-system-context";
    Context system = (Context) thread.getDeclaredMethod("getSystemContext").invoke(activityThread);
    phase = "real-package-context";
    Context context = system.createPackageContext(APP, 0);
    if (!context.getPackageName().equals(APP)
        || !context.getNoBackupFilesDir().getCanonicalFile().equals(base)) {
      throw new IllegalStateException();
    }
    if (Security.getProvider("AndroidKeyStore") == null) {
      Class.forName("android.security.keystore2.AndroidKeyStoreProvider")
          .getDeclaredMethod("install").invoke(null);
    }
    Class<?> storeClass = Class.forName("org.foundation.session.FoundationSessionStore");
    Constructor<?> constructor = storeClass.getDeclaredConstructor(Context.class);
    constructor.setAccessible(true);
    Object store = constructor.newInstance(context);
    Object codec = Class.forName("org.foundation.session.FoundationSessionPayloadCodecV3")
        .getDeclaredField("INSTANCE").get(null);
    Object json = Class.forName("org.foundation.storage.FoundationResourceJsonV3")
        .getDeclaredField("INSTANCE").get(null);
    phase = "existing-os-read-locks";
    try (RandomAccessFile boot = new RandomAccessFile(bootLock, "r");
         FileLock bootHeld = lock(boot);
         RandomAccessFile ledger = new RandomAccessFile(sessionLock, "r");
         FileLock sessionHeld = lock(ledger)) {
      String before = hash(Files.readAllBytes(state.toPath()));
      sourceHashBefore = before;
      long timestampBefore = state.lastModified();
      phase = "attachV3Active";
      long start = SystemClock.elapsedRealtimeNanos();
      byte[] cipher = (byte[]) call(store, "attachV3Active", new Class<?>[0]);
      captureMs = ms(start);
      cipherBytes = cipher.length;
      phase = "attachV3Payload";
      start = SystemClock.elapsedRealtimeNanos();
      JSONObject payload;
      try {
        payload = (JSONObject) call(store, "attachV3Payload", new Class<?>[] {byte[].class}, cipher);
      } finally {
        payloadPrefixMs = ms(start);
        sourceHashAfter = hash(Files.readAllBytes(state.toPath()));
        if (!sourceHashBefore.equals(sourceHashAfter)) throw new IllegalStateException();
      }
      double decodeMs = payloadPrefixMs;
      JSONArray timings = new JSONArray();
      for (int round = 1; round <= 2; round++) {
        JSONObject row = new JSONObject().put("round", round);
        phase = "pure-validate";
        start = SystemClock.elapsedRealtimeNanos();
        call(codec, "validate", new Class<?>[] {JSONObject.class, String.class, String.class}, payload, APP, INSTALLATION);
        row.put("validateMs", ms(start));
        phase = "pure-encode";
        start = SystemClock.elapsedRealtimeNanos();
        byte[] encoded = (byte[]) call(codec, "encode", new Class<?>[] {JSONObject.class, String.class, String.class}, payload, APP, INSTALLATION);
        row.put("encodeMs", ms(start)).put("encodedBytes", encoded.length);
        phase = "pure-canonical";
        start = SystemClock.elapsedRealtimeNanos();
        String canonical = (String) call(json, "canonical", new Class<?>[] {Object.class}, payload);
        row.put("canonicalMs", ms(start)).put("canonicalBytes", canonical.getBytes("UTF-8").length);
        phase = "pure-parse";
        start = SystemClock.elapsedRealtimeNanos();
        call(json, "parse", new Class<?>[] {byte[].class, int.class}, canonical.getBytes("UTF-8"), 1048576);
        row.put("parseMs", ms(start));
        timings.put(row);
      }
      String after = hash(Files.readAllBytes(state.toPath()));
      if (!before.equals(after) || timestampBefore != state.lastModified()
          || !before.equals(hash(cipher))) throw new IllegalStateException();
      System.out.println(new JSONObject().put("formatVersion", 1)
          .put("kind", "same-uid-readonly-session-source-profile")
          .put("cipherBytes", cipher.length).put("cipherSha256Before", before)
          .put("cipherSha256After", after).put("sourceUnchanged", true)
          .put("captureMs", captureMs).put("decryptAndFullCodecMs", decodeMs)
          .put("businessReceiptCount", payload.getJSONArray("receipts").length())
          .put("lifecycleReceiptCount", payload.getJSONObject("lifecycle").getJSONArray("receipts").length())
          .put("rounds", timings).put("keysCreatedOrDeleted", false)
          .put("plaintextOrCredentialsExported", false));
    }
  }
}
