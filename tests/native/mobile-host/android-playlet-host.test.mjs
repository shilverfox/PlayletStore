import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

const androidRoot = path.join(repoRoot, 'apps/mobile/android/app/src/main');
const authProviderPath = path.join(
  androidRoot,
  'java/com/boilerplate/playlet/PlayletAuthProvider.kt',
);
const deepLinkParserPath = path.join(
  androidRoot,
  'java/com/boilerplate/playlet/PlayletDeepLinkParser.kt',
);
const crashBootstrapPath = path.join(
  androidRoot,
  'java/com/boilerplate/playlet/PlayletCrashBootstrap.kt',
);
const mainApplicationPath = path.join(
  androidRoot,
  'java/com/boilerplate/MainApplication.kt',
);
const manifestPath = path.join(androidRoot, 'AndroidManifest.xml');
const liteRuntimePath = path.join(
  repoRoot,
  'packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/LiteRuntime.kt',
);

function assertBalancedDelimiters(source, label) {
  let braces = 0;
  let parens = 0;
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '(') parens++;
    else if (ch === ')') parens--;
    assert.ok(braces >= 0, `${label}: unmatched closing brace at index ${i}`);
    assert.ok(parens >= 0, `${label}: unmatched closing paren at index ${i}`);
  }
  assert.equal(braces, 0, `${label}: unbalanced curly braces`);
  assert.equal(parens, 0, `${label}: unbalanced parentheses`);
}

test('PlayletAuthProvider.kt implements LiteAuthenticationProvider and frozen Mock Backend contract', () => {
  const source = fs.readFileSync(authProviderPath, 'utf8');
  const liteRuntime = fs.readFileSync(liteRuntimePath, 'utf8');

  // Verify foundation interface contract matches
  assert.match(liteRuntime, /fun interface LiteAuthenticationProvider/);
  assert.match(
    liteRuntime,
    /fun authenticate\(\s*request: LiteAuthenticationRequest,\s*complete: \(LiteAuthenticationResult\?\) -> Unit,?\s*\)/,
  );

  // Package & interface conformance
  assert.match(source, /^package com\.boilerplate\.playlet\b/m);
  assert.match(source, /import org\.foundation\.session\.lite\.LiteAuthenticationProvider/);
  assert.match(source, /class PlayletAuthProvider\([\s\S]*?\)\s*:\s*LiteAuthenticationProvider/);
  assert.match(
    source,
    /override fun authenticate\(\s*request: LiteAuthenticationRequest,\s*complete: \(LiteAuthenticationResult\?\) -> Unit,?\s*\)/,
  );

  // Configurable baseUrl + frozen Mock Backend paths + OkHttp
  assert.match(source, /import okhttp3\.OkHttpClient/);
  assert.match(source, /DEFAULT_BASE_URL\s*=\s*"http:\/\/127\.0\.0\.1:18080"/);
  assert.match(source, /PATH_LOGIN\s*=\s*"\/api\/v1\/auth\/login"/);
  assert.match(source, /PATH_REFRESH\s*=\s*"\/api\/v1\/auth\/refresh"/);

  // Supports alice / bob via accountIdHint and refresh via request.credentials?.refreshToken
  assert.match(source, /request\.accountIdHint/);
  assert.match(source, /"alice"/);
  assert.match(source, /"bob"/);
  assert.match(source, /request\.credentials\?\.refreshToken/);

  // Proper error mapping
  assert.match(source, /INVALID_CREDENTIALS/);
  assert.match(source, /REFRESH_EXPIRED/);

  // Strict no-plaintext-secret logging check
  const logLines = source
    .split('\n')
    .filter((line) => /\bLog\.[vdiwea]\s*\(/.test(line) || /\bprintln\s*\(/.test(line));
  assert.ok(logLines.length > 0, 'Expected sanitized diagnostic log line');
  for (const line of logLines) {
    assert.doesNotMatch(
      line,
      /accessToken|refreshToken|password|bodyText|credentials/i,
      `Log statement must never log secrets: ${line}`,
    );
  }

  assertBalancedDelimiters(source, 'PlayletAuthProvider.kt');
});

test('PlayletDeepLinkParser.kt validates playletstore:// scheme and clamps invalid episodes', () => {
  const source = fs.readFileSync(deepLinkParserPath, 'utf8');

  assert.match(source, /^package com\.boilerplate\.playlet\b/m);
  assert.match(source, /object PlayletDeepLinkParser/);
  assert.match(source, /const val SCHEME\s*=\s*"playletstore"/);
  assert.match(source, /const val HOST_PLAYLET\s*=\s*"playlet"/);
  assert.match(source, /const val DEFAULT_EPISODE\s*=\s*1/);
  assert.match(source, /if \(scheme != SCHEME\) return null/);
  assert.match(source, /if \(host != HOST_PLAYLET\) return null/);
  assert.match(source, /parsed == null \|\| parsed < DEFAULT_EPISODE \|\| parsed > maxEpisodes/);
  assert.match(source, /"\$SCHEME:\/\/\$HOST_PLAYLET\/\$playletId\?\$QUERY_EPISODE=\$episode"/);

  assertBalancedDelimiters(source, 'PlayletDeepLinkParser.kt');
});

test('AndroidManifest.xml wires playletstore:// DeepLink and camera/photo permissions additively', () => {
  const manifest = fs.readFileSync(manifestPath, 'utf8');

  // Existing permissions and MainActivity LAUNCHER filter preserved
  assert.match(manifest, /android\.permission\.INTERNET/);
  assert.match(manifest, /android\.permission\.ACCESS_NETWORK_STATE/);
  assert.match(manifest, /android:name="\.MainApplication"/);
  assert.match(manifest, /android:name="\.MainActivity"/);
  assert.match(manifest, /android\.intent\.action\.MAIN/);
  assert.match(manifest, /android\.intent\.category\.LAUNCHER/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);

  // Additive DeepLink intent-filter for playletstore://playlet
  assert.match(
    manifest,
    /<intent-filter>[\s\S]*?android\.intent\.action\.VIEW[\s\S]*?android\.intent\.category\.DEFAULT[\s\S]*?android\.intent\.category\.BROWSABLE[\s\S]*?<data\s+android:scheme="playletstore"\s+android:host="playlet"\s*\/>[\s\S]*?<\/intent-filter>/,
  );

  // Camera and photo permissions declared
  assert.match(manifest, /android\.permission\.CAMERA/);
  assert.match(manifest, /android\.permission\.READ_MEDIA_IMAGES/);
  assert.match(manifest, /android\.permission\.READ_EXTERNAL_STORAGE/);
  assert.match(manifest, /android\.hardware\.camera\.any/);
});

test('PlayletCrashBootstrap.kt chains UncaughtExceptionHandler + ANR Watchdog without secret leaks', () => {
  const source = fs.readFileSync(crashBootstrapPath, 'utf8');

  assert.match(source, /^package com\.boilerplate\.playlet\b/m);
  assert.match(source, /object PlayletCrashBootstrap/);
  assert.match(source, /fun install\(\s*application: Application/);
  assert.match(source, /Thread\.getDefaultUncaughtExceptionHandler\(\)/);
  assert.match(source, /Thread\.setDefaultUncaughtExceptionHandler/);
  assert.match(source, /prior\?\.uncaughtException\(thread, throwable\)/);
  assert.match(source, /Looper\.getMainLooper\(\)/);
  assert.match(source, /Debug\.isDebuggerConnected\(\)/);
  assert.match(source, /scrubInlineSecrets/);

  const logLines = source
    .split('\n')
    .filter((line) => /\bLog\.[vdiwea]\s*\(/.test(line) || /\bprintln\s*\(/.test(line));
  assert.ok(logLines.length > 0, 'Expected sanitized crash/ANR log lines');
  for (const line of logLines) {
    assert.doesNotMatch(
      line,
      /accessToken|refreshToken|password|credentials/i,
      `Log statement must never log secrets: ${line}`,
    );
  }

  assertBalancedDelimiters(source, 'PlayletCrashBootstrap.kt');
});

test('MainApplication.kt registers FoundationVideoPackage, FoundationWebViewPackage, and PlayletCrashBootstrap.install(this)', () => {
  const source = fs.readFileSync(mainApplicationPath, 'utf8');

  assert.match(source, /add\((?:com\.boilerplate\.playlet\.)?FoundationVideoPackage\(\)\)/);
  assert.match(source, /add\((?:com\.boilerplate\.playlet\.)?FoundationWebViewPackage\(\)\)/);
  assert.match(
    source,
    /override fun onCreate\(\)\s*\{[\s\S]*?(?:com\.boilerplate\.playlet\.)?PlayletCrashBootstrap\.install\(this\)/,
  );
  assertBalancedDelimiters(source, 'MainApplication.kt');
});
