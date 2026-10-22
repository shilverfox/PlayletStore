import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const entitlements = path.join(root, 'artifacts/ios-simulator-entitlements.plist');
// This local identity is for simulator tests only. Device builds require the real team/profile.
writeFileSync(entitlements, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>application-identifier</key><string>LOCALTEST.org.reactjs.native.example.Boilerplate</string><key>keychain-access-groups</key><array><string>LOCALTEST.org.reactjs.native.example.Boilerplate</string></array><key>get-task-allow</key><true/></dict></plist>`);
// Xcode embeds the simulator entitlement section and signs all required components.
// Signing only the outer .app after an unsigned build is insufficient for simulator launch.
const result = spawnSync('xcodebuild', ['-workspace', 'Boilerplate.xcworkspace', '-scheme', 'Boilerplate', '-configuration', 'Release', '-sdk', 'iphonesimulator', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', path.join(root, 'artifacts/ios-derived'), 'CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', 'FOUNDATION_INTERNAL_HOST=YES', `CODE_SIGN_ENTITLEMENTS=${entitlements}`, 'build'], { cwd: path.join(root, 'apps/mobile/ios'), stdio: 'inherit' });
process.exitCode = result.status ?? 1;
