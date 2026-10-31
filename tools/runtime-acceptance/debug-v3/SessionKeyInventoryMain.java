package org.foundation.qualification;

import android.os.SystemClock;
import android.system.Os;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Enumeration;
import javax.crypto.SecretKey;
import org.json.JSONArray;
import org.json.JSONObject;

/** Fixed same-UID readonly inventory. Never serializes aliases or obtains key bytes. */
public final class SessionKeyInventoryMain {
  private static final String APP = "org.foundation.debug.v3qualification.r1";
  private static final String INSTALLATION = "ff7ca66e-985d-42d2-8b57-33d311f61b0f";
  private static final String[] NAMES = {"network-retirement", "debug-registry", "session-commit"};
  private static final String[] PREFIXES = {
      "foundation.session.network.retired." + APP + "." + INSTALLATION + ".",
      "foundation.session.debug.registry." + APP + "." + INSTALLATION + ".",
      "foundation.commit.session." + APP + "." + INSTALLATION + "."
  };

  private static double ms(long start) {
    return (SystemClock.elapsedRealtimeNanos() - start) / 1000000.0;
  }

  public static void main(String[] args) {
    try {
      inventory(args);
    } catch (Throwable failure) {
      // Do not let platform/JCA exception messages disclose alias names.
      System.out.println("{\"kind\":\"inventory-blocked\",\"errorClass\":\""
          + failure.getClass().getSimpleName() + "\"}");
      System.exit(2);
    }
  }

  private static void inventory(String[] args) throws Exception {
    if (args.length != 0 || Os.getuid() != 10144) {
      throw new IllegalArgumentException("fixed qualification UID required");
    }
    long totalStart = SystemClock.elapsedRealtimeNanos();
    // app_process lacks the application bootstrap that normally installs this
    // platform provider. Installing the actual provider mints no key material.
    Class.forName("android.security.keystore2.AndroidKeyStoreProvider")
        .getDeclaredMethod("install").invoke(null);
    KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
    long loadStart = SystemClock.elapsedRealtimeNanos();
    keys.load(null);
    double storeLoadMs = ms(loadStart);
    ArrayList<ArrayList<String>> groups = new ArrayList<>();
    for (int i = 0; i < PREFIXES.length; i++) groups.add(new ArrayList<>());
    long enumerateStart = SystemClock.elapsedRealtimeNanos();
    int count = 0;
    Enumeration<String> aliases = keys.aliases();
    while (aliases.hasMoreElements()) {
      String alias = aliases.nextElement();
      if (++count > 10000) throw new IllegalStateException("inventory bound exceeded");
      for (int i = 0; i < PREFIXES.length; i++) {
        if (alias.startsWith(PREFIXES[i])) groups.get(i).add(alias);
      }
    }
    double enumerationMs = ms(enumerateStart);
    JSONArray categories = new JSONArray();
    for (int i = 0; i < PREFIXES.length; i++) {
      long maxVersion = 0;
      long start = SystemClock.elapsedRealtimeNanos();
      double maxLoadMs = 0;
      for (String alias : groups.get(i)) {
        String suffix = alias.substring(PREFIXES[i].length());
        if (!suffix.matches("[1-9][0-9]{0,15}\\.[a-f0-9]{64}")) {
          throw new IllegalStateException("fixed prefix version shape rejected");
        }
        maxVersion = Math.max(maxVersion, Long.parseLong(suffix.substring(0, suffix.indexOf('.'))));
        long oneStart = SystemClock.elapsedRealtimeNanos();
        if (!(keys.getKey(alias, null) instanceof SecretKey)) {
          throw new IllegalStateException("fixed prefix key type rejected");
        }
        maxLoadMs = Math.max(maxLoadMs, ms(oneStart));
      }
      categories.put(new JSONObject().put("category", NAMES[i])
          .put("count", groups.get(i).size()).put("maxVersion", maxVersion)
          .put("allKeysLoadMs", ms(start)).put("maxSingleKeyLoadMs", maxLoadMs));
    }
    System.out.println(new JSONObject().put("formatVersion", 1)
        .put("kind", "same-uid-readonly-keystore-floor-inventory")
        .put("uid", Os.getuid()).put("allAliasesCount", count)
        .put("keyStoreLoadMs", storeLoadMs).put("enumerationMs", enumerationMs)
        .put("categories", categories).put("totalMs", ms(totalStart))
        .put("keysCreatedOrDeleted", false).put("keyBytesOrAliasesExported", false));
  }
}
