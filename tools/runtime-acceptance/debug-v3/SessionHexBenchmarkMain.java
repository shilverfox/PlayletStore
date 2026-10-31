package org.foundation.qualification;

import android.os.Debug;
import android.os.SystemClock;
import android.system.Os;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Fixed public data only. No Context, filesystem, Session store, keys or authority calls. */
public final class SessionHexBenchmarkMain {
  private static final char[] HEX = "0123456789abcdef".toCharArray();
  private static volatile int consumed;
  private static Object registry;
  private static Method digest;
  private static Method canonical;

  private static String manualHex(byte[] bytes) {
    char[] output = new char[bytes.length * 2];
    for (int i = 0; i < bytes.length; i++) {
      int value = bytes[i] & 255;
      output[2 * i] = HEX[value >>> 4];
      output[2 * i + 1] = HEX[value & 15];
    }
    return new String(output);
  }

  private static String originalByteHex(byte[] bytes) {
    StringBuilder output = new StringBuilder();
    for (byte value : bytes) output.append(String.format("%02x", value));
    return output.toString();
  }

  private static String actualDigest(JSONObject fixture) throws Exception {
    return (String) digest.invoke(registry, fixture);
  }

  private static String manualDigest(JSONObject fixture) throws Exception {
    // One reflection call on each side. Both canonicalize the same actual
    // JSONObject and freshly instantiate SHA256 on EVERY measured iteration.
    String text = (String) canonical.invoke(registry, fixture);
    byte[] bytes = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
    return manualHex(bytes);
  }

  private static void equal(String expected, String actual) {
    if (!expected.equals(actual)) throw new IllegalStateException("Public vector differs");
  }

  private static void vectors(JSONObject small, JSONObject large) throws Exception {
    equal("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        manualHex(MessageDigest.getInstance("SHA-256").digest(new byte[0])));
    equal("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        manualHex(MessageDigest.getInstance("SHA-256").digest("abc".getBytes(StandardCharsets.US_ASCII))));
    byte[] publicKey = new byte[20];
    Arrays.fill(publicKey, (byte) 11);
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(publicKey, "HmacSHA256"));
    equal("b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
        manualHex(mac.doFinal("Hi There".getBytes(StandardCharsets.US_ASCII))));
    Locale previous = Locale.getDefault();
    try {
      for (Locale locale : new Locale[] {Locale.US, Locale.CHINA, new Locale("ar", "EG"), new Locale("tr", "TR")}) {
        Locale.setDefault(locale);
        byte[] all = new byte[256];
        for (int i = 0; i < all.length; i++) {
          all[i] = (byte) i;
          equal(String.format("%02x", all[i]), manualHex(new byte[] {all[i]}));
        }
        equal(originalByteHex(all), manualHex(all));
        equal("", manualHex(new byte[0]));
        equal("00010f107f8081feff", manualHex(new byte[] {0, 1, 15, 16, 127, (byte) 128, (byte) 129, (byte) 254, (byte) 255}));
        for (int size : new int[] {1, 31, 32, 33, 64, 256}) {
          byte[] bytes = new byte[size];
          for (int i = 0; i < size; i++) bytes[i] = (byte) (i * 73 + 19);
          equal(originalByteHex(bytes), manualHex(bytes));
        }
        equal(actualDigest(small), manualDigest(small));
        equal(actualDigest(large), manualDigest(large));
      }
    } finally {
      Locale.setDefault(previous);
    }
  }

  private static JSONObject measurement(JSONObject fixture, boolean manual, int iterations) throws Exception {
    long cpu = Debug.threadCpuTimeNanos(), wall = SystemClock.elapsedRealtimeNanos();
    for (int i = 0; i < iterations; i++) {
      String result = manual ? manualDigest(fixture) : actualDigest(fixture);
      consumed ^= result.hashCode();
    }
    long endedWall = SystemClock.elapsedRealtimeNanos(), endedCpu = Debug.threadCpuTimeNanos();
    return new JSONObject().put("strategy", manual ? "actual-canonical-fresh-sha256-manual-hex" : "actual-production-registry-digest")
        .put("iterations", iterations).put("wallNs", endedWall - wall).put("threadCpuNs", endedCpu - cpu);
  }

  private static JSONObject benchmark(String name, JSONObject fixture, int iterations, int warmup) throws Exception {
    for (int i = 0; i < warmup; i++) {
      consumed ^= actualDigest(fixture).hashCode();
      consumed ^= manualDigest(fixture).hashCode();
    }
    JSONArray rounds = new JSONArray();
    for (int round = 0; round < 6; round++) {
      JSONArray pair = new JSONArray();
      boolean manualFirst = (round & 1) != 0;
      pair.put(measurement(fixture, manualFirst, iterations));
      pair.put(measurement(fixture, !manualFirst, iterations));
      rounds.put(new JSONObject().put("round", round + 1).put("manualFirst", manualFirst).put("measurements", pair));
    }
    return new JSONObject().put("name", name).put("canonicalBytes", ((String) canonical.invoke(registry, fixture)).getBytes(StandardCharsets.UTF_8).length)
        .put("sha256", actualDigest(fixture)).put("warmupPerStrategy", warmup).put("rounds", rounds);
  }

  public static void main(String[] args) throws Exception {
    if (args.length != 1 || Os.getuid() != Integer.parseInt(args[0]) || Os.getuid() < 10000) throw new IllegalArgumentException();
    Class<?> type = Class.forName("org.foundation.session.FoundationDebugIdentityRegistry");
    registry = type.getDeclaredField("INSTANCE").get(null);
    digest = type.getDeclaredMethod("digest", Object.class);
    canonical = type.getDeclaredMethod("canonical", Object.class);
    digest.setAccessible(true);
    canonical.setAccessible(true);
    JSONObject small = new JSONObject().put("kind", "fixed-public-hex-fixture").put("sequence", 17).put("enabled", true)
        .put("nested", new JSONObject().put("label", "public-example").put("none", JSONObject.NULL))
        .put("values", new JSONArray().put(0).put(15).put(127).put(128).put(255));
    char[] text = new char[10000];
    for (int i = 0; i < text.length; i++) text[i] = (char) ('a' + i % 26);
    JSONObject large = new JSONObject(small.toString()).put("publicText", new String(text));
    vectors(small, large);
    JSONArray cases = new JSONArray().put(benchmark("small-public-json", small, 128, 64)).put(benchmark("10k-public-json", large, 32, 24));
    System.out.println(new JSONObject().put("formatVersion", 1).put("kind", "same-uid-fixed-public-hex-microbenchmark")
        .put("uid", Os.getuid()).put("knownVectorsAndAll256BytesAcrossFourLocalesEquivalent", true)
        .put("productionMethods", new JSONArray().put("FoundationDebugIdentityRegistry.digest(Object)").put("FoundationDebugIdentityRegistry.canonical(Object)"))
        .put("fixedPublicFixturesOnly", true).put("protectedPayloadOrKeyRead", false).put("sessionStoreOrAuthorityMethodsCalled", false)
        .put("appRestartOrInstall", false).put("checksumConsumed", consumed).put("cases", cases));
  }
}
