#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_SHIMS_PATH = path.resolve(__dirname, 'harmony-sdk-types.d.ts');

export const HARMONY_ETS_FILES = Object.freeze([
  'packages/foundation-video/harmony/src/main/ets/FoundationVideoBridge.ets',
  'packages/foundation-video/harmony/src/main/ets/FoundationVideoSurface.ets',
  'packages/foundation-payment/harmony/src/main/ets/FoundationPaymentAdapter.ets',
  'packages/foundation-privacy/harmony/src/main/ets/FoundationConsentGate.ets',
  'packages/foundation-push/harmony/src/main/ets/FoundationPushBridge.ets',
  'packages/foundation-push/harmony/src/main/ets/GeTuiPushProvider.ets',
  'packages/foundation-webview/harmony/src/main/ets/FoundationWebViewGuard.ets',
  'packages/foundation-webview/harmony/src/main/ets/FoundationWebViewComponent.ets',
  'packages/foundation-share/harmony/src/main/ets/FoundationShareBridge.ets',
  'packages/foundation-offline-media/harmony/src/main/ets/FoundationOfflineMediaStore.ets',
  'packages/foundation-realtime/harmony/src/main/ets/FoundationRealtimeSocket.ets',
  'packages/foundation-biometrics/harmony/src/main/ets/FoundationBiometricsBridge.ets',
  'packages/foundation-media-picker/harmony/src/main/ets/FoundationMediaPickerBridge.ets',
  'packages/foundation-background-tasks/harmony/src/main/ets/FoundationBackgroundScheduler.ets',
  'packages/foundation-native-observability/harmony/src/main/ets/FoundationCrashAnrHook.ets',
]);

const ARKUI_CONTAINERS = new Set(['Stack', 'Column', 'Row', 'Flex', 'RelativeContainer']);

/**
 * Transforms ArkUI declarative syntax (`struct Name { ... }` and trailing-closure
 * container blocks like `Column() { ... }`) into valid TypeScript in-memory while
 * preserving exact 1-to-1 line numbers so all logic, types, imports, and callbacks
 * inside ArkUI components are genuinely type-checked by `ts.createProgram`.
 */
export function transformArkUiForTypeCheck(source) {
  let out = source.replace(/^(\s*(?:export\s+)?)struct(\s+[A-Za-z_$][A-Za-z0-9_$]*\b)/gm, '$1class$2');

  const containerPattern = /\b(Stack|Column|Row|Flex|RelativeContainer)\(\s*\)\s*\{/g;
  const openMatches = [];
  let match;
  while ((match = containerPattern.exec(out)) !== null) {
    if (ARKUI_CONTAINERS.has(match[1])) {
      openMatches.push({
        start: match.index,
        openBraceIndex: match.index + match[0].length - 1,
        name: match[1],
      });
    }
  }

  if (openMatches.length === 0) {
    return out;
  }

  // Locate the matching closing brace for each ArkUI container trailing closure.
  const edits = [];
  for (const item of openMatches) {
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let closeBraceIndex = -1;

    for (let i = item.openBraceIndex; i < out.length; i += 1) {
      const ch = out[i];
      const next = out[i + 1];

      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 1;
        }
        continue;
      }
      if (inSingle) {
        if (ch === '\\') {
          i += 1;
        } else if (ch === "'") {
          inSingle = false;
        }
        continue;
      }
      if (inDouble) {
        if (ch === '\\') {
          i += 1;
        } else if (ch === '"') {
          inDouble = false;
        }
        continue;
      }
      if (inTemplate) {
        if (ch === '\\') {
          i += 1;
        } else if (ch === '`') {
          inTemplate = false;
        }
        continue;
      }

      if (ch === '/' && next === '/') {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        continue;
      }
      if (ch === '`') {
        inTemplate = true;
        continue;
      }

      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          closeBraceIndex = i;
          break;
        }
      }
    }

    if (closeBraceIndex !== -1) {
      edits.push({
        start: item.start,
        end: item.openBraceIndex + 1,
        replacement: `${item.name}(() => {`,
      });
      edits.push({
        start: closeBraceIndex,
        end: closeBraceIndex + 1,
        replacement: '})',
      });
    }
  }

  // Apply edits from right to left so indices stay valid.
  edits.sort((a, b) => b.start - a.start);
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }

  return out;
}

function loadTypeScript(rootDir) {
  const require = createRequire(path.join(rootDir, 'package.json'));
  return require('typescript');
}

export function verifyHarmonyArktsCompile({
  rootDir = DEFAULT_ROOT_DIR,
  files = HARMONY_ETS_FILES,
  shimsPath = DEFAULT_SHIMS_PATH,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const missingFiles = [];
  const virtualToReal = new Map();
  const virtualContents = new Map();
  const rootNames = [];

  if (!fs.existsSync(shimsPath)) {
    return {
      status: 'fail',
      checkedCount: 0,
      details: `Missing HarmonyOS SDK ambient type declarations: ${shimsPath}`,
      error: `Missing shims file: ${shimsPath}`,
    };
  }
  rootNames.push(shimsPath);

  for (const relPath of files) {
    const absEtsPath = path.resolve(resolvedRoot, relPath);
    if (!fs.existsSync(absEtsPath)) {
      missingFiles.push(relPath);
      continue;
    }
    const rawSource = fs.readFileSync(absEtsPath, 'utf8');
    const virtualTsPath = absEtsPath.replace(/\.ets$/, '.ts');
    const transformed = transformArkUiForTypeCheck(rawSource);
    virtualToReal.set(virtualTsPath, relPath);
    virtualContents.set(virtualTsPath, transformed);
    rootNames.push(virtualTsPath);
  }

  if (missingFiles.length > 0) {
    const details = `Missing ${missingFiles.length} HarmonyOS .ets file(s): ${missingFiles.join(', ')}`;
    return {
      status: 'fail',
      checkedCount: files.length - missingFiles.length,
      details,
      error: details,
    };
  }

  const ts = loadTypeScript(resolvedRoot);

  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    experimentalDecorators: true,
    skipLibCheck: true,
    types: [],
  };

  const baseHost = ts.createCompilerHost(compilerOptions);
  const host = {
    ...baseHost,
    fileExists(fileName) {
      if (virtualContents.has(fileName)) return true;
      return baseHost.fileExists(fileName);
    },
    readFile(fileName) {
      if (virtualContents.has(fileName)) return virtualContents.get(fileName);
      return baseHost.readFile(fileName);
    },
    getSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile) {
      if (virtualContents.has(fileName)) {
        return ts.createSourceFile(fileName, virtualContents.get(fileName), languageVersion, true);
      }
      return baseHost.getSourceFile(
        fileName,
        languageVersion,
        onError,
        shouldCreateNewSourceFile,
      );
    },
  };

  const program = ts.createProgram({
    rootNames,
    options: compilerOptions,
    host,
  });

  const allDiagnostics = ts.getPreEmitDiagnostics(program);
  const formattedErrors = [];

  for (const diag of allDiagnostics) {
    if (diag.category !== ts.DiagnosticCategory.Error) {
      continue;
    }
    const message = ts.flattenDiagnosticMessageText(diag.messageText, '\n');
    if (diag.file && typeof diag.start === 'number') {
      const { line, character } = diag.file.getLineAndCharacterOfPosition(diag.start);
      const displayPath =
        virtualToReal.get(diag.file.fileName) ??
        path.relative(resolvedRoot, diag.file.fileName);
      formattedErrors.push(
        `${displayPath}:${line + 1}:${character + 1} - error TS${diag.code}: ${message}`,
      );
    } else {
      formattedErrors.push(`error TS${diag.code}: ${message}`);
    }
  }

  const checkedCount = virtualToReal.size;
  if (formattedErrors.length > 0) {
    const details =
      `HarmonyOS ArkTS type-check failed across ${checkedCount} file(s) with ${formattedErrors.length} error(s):\n` +
      formattedErrors.join('\n');
    return {
      status: 'fail',
      checkedCount,
      details,
      error: formattedErrors.join('\n'),
    };
  }

  return {
    status: 'pass',
    checkedCount,
    details: `HarmonyOS ArkTS type-check passed: ${checkedCount}/${files.length} .ets files compiled with 0 errors (TypeScript ${ts.version}).`,
  };
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === path.resolve(__filename);
}

if (isDirectRun()) {
  const result = verifyHarmonyArktsCompile();
  if (result.status === 'pass') {
    console.log(result.details);
    process.exit(0);
  } else {
    console.error(result.details);
    process.exit(1);
  }
}
