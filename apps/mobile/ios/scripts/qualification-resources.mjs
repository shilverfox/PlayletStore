import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { canonicalJson } from '@foundation/module-contracts';
import { candidateSigningPolicyHash } from '@foundation/federation-build/runtime-identity';
import { isOwnedScopeDirectory } from '../../../../tools/runtime-acceptance/debug-v3/scope.mjs';

const defaultRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../..',
);
const native = [
  'native-host-manifest.json',
  'host-modules.json',
  'module-host-acceptance.json',
];
const diagnostic = [
  'installationFixture.json',
  'configFixture.json',
  'upgradeFixture.json',
];
const requireInput = (value) => {
  if (!value) throw Error('E_IOS_QUALIFICATION_INPUT');
};
function plain(file) {
  const stat = fs.lstatSync(file);
  requireInput(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1048576);
  requireInput(
    fs.realpathSync(file) ===
      path.join(fs.realpathSync(path.dirname(file)), path.basename(file)),
  );
  return fs.readFileSync(file);
}
function inside(root, file) {
  requireInput(
    path.isAbsolute(file) && !path.relative(root, file).startsWith('..'),
  );
  let current = root;
  for (const part of path.relative(root, file).split(path.sep)) {
    current = path.join(current, part);
    requireInput(!fs.lstatSync(current).isSymbolicLink());
  }
}
export function qualificationResourcePlan({
  root = defaultRoot,
  env = process.env,
} = {}) {
  const override = env.FOUNDATION_QUALIFICATION_POLICY_DIRECTORY;
  const pinnedPath = env.FOUNDATION_QUALIFICATION_PINNED_POLICY;
  const qualified = override !== undefined || pinnedPath !== undefined;
  let policy, policyHash, checkedInfoHash, checkedEntitlementsHash;
  if (qualified) {
    requireInput(
      override &&
        pinnedPath &&
        env.CONFIGURATION === 'Debug' &&
        env.PLATFORM_NAME === 'iphonesimulator' &&
        env.FOUNDATION_INTERNAL_HOST === 'YES' &&
        env.CODE_SIGNING_ALLOWED === 'YES' &&
        env.CODE_SIGN_IDENTITY === '-',
    );
    const scope = path.dirname(path.resolve(override));
    requireInput(
      isOwnedScopeDirectory(root, scope) &&
        /^ios-r[1-9][0-9]*$/.test(path.basename(scope)) &&
        override === path.join(scope, 'policy'),
    );
    const inputs = path.join(scope, 'ios-build-inputs');
    requireInput(
      pinnedPath === path.join(inputs, 'pinned-ios-policy.json') &&
        env.INFOPLIST_FILE === path.join(inputs, 'Info.plist') &&
        env.CODE_SIGN_ENTITLEMENTS ===
          path.join(inputs, 'qualification.entitlements'),
    );
    for (const file of [
      pinnedPath,
      env.INFOPLIST_FILE,
      env.CODE_SIGN_ENTITLEMENTS,
    ])
      inside(root, file);
    policy = JSON.parse(
      plain(
        path.join(root, 'tests/fixtures/debug-v3-qualification-policy.json'),
      ),
    ).ios;
    const supplied = JSON.parse(plain(pinnedPath));
    policyHash = candidateSigningPolicyHash(policy);
    requireInput(
      policy.platform === 'ios-simulator' &&
        policy.appId === 'com.playlet.foundation.debugqualification.r1' &&
        policyHash === candidateSigningPolicyHash(supplied) &&
        env.PRODUCT_BUNDLE_IDENTIFIER === policy.appId,
    );
    checkedInfoHash = createHash('sha256')
      .update(plain(env.INFOPLIST_FILE))
      .digest('hex');
    checkedEntitlementsHash = createHash('sha256')
      .update(plain(env.CODE_SIGN_ENTITLEMENTS))
      .digest('hex');
    const check = spawnSync(
      'python3',
      [
        '-c',
        `import json,sys,plistlib
v=json.load(sys.stdin)
with open(v['base'],'rb') as f: expected=plistlib.load(f)
p=v['policy']; expected.update({'FoundationCandidateKeyProviderEnabled':True,'FoundationCandidateKeyAccessGroup':p['accessGroup'],'FoundationCandidateKeyAppIdentifierPrefix':p['appIdentifierPrefix'],'FoundationCandidateKeySigningPolicyHash':v['hash']})
with open(v['info'],'rb') as f: actual=plistlib.load(f)
with open(v['entitlements'],'rb') as f: ent=plistlib.load(f)
assert actual==expected
assert actual['CFBundleIdentifier'] in [p['appId'],'$(PRODUCT_BUNDLE_IDENTIFIER)']
assert actual['FoundationInternalHost'] in ['YES','$(FOUNDATION_INTERNAL_HOST)']
assert ent=={'application-identifier':p['appIdentifierPrefix']+'.'+p['appId'],'keychain-access-groups':[p['accessGroup']],'get-task-allow':True}
`,
      ],
      {
        input: JSON.stringify({
          base: path.join(root, 'apps/mobile/ios/Boilerplate/Info.plist'),
          info: env.INFOPLIST_FILE,
          entitlements: env.CODE_SIGN_ENTITLEMENTS,
          policy,
          hash: policyHash,
        }),
        encoding: 'utf8',
      },
    );
    requireInput(!check.error && check.status === 0);
    requireInput(
      checkedInfoHash ===
        createHash('sha256').update(plain(env.INFOPLIST_FILE)).digest('hex'),
    );
    requireInput(
      checkedEntitlementsHash ===
        createHash('sha256')
          .update(plain(env.CODE_SIGN_ENTITLEMENTS))
          .digest('hex'),
    );
  }
  const jobs = native.map((name) => ({
    name,
    source: qualified
      ? path.join(override, name)
      : path.join(root, 'apps/mobile', name),
  }));
  if (
    env.FOUNDATION_INTERNAL_HOST === 'YES' &&
    env.CONFIGURATION !== 'Production'
  )
    jobs.push(
      ...diagnostic.map((name) => ({
        name,
        source: qualified
          ? path.join(override, name)
          : path.join(root, 'apps/mobile/src/foundation', name),
      })),
    );
  for (const job of jobs) {
    inside(root, job.source);
    const bytes = plain(job.source);
    JSON.parse(bytes.toString('utf8'));
    job.sha256 = createHash('sha256').update(bytes).digest('hex');
  }
  if (!qualified) return { qualified, policyHash, jobs };
  const inputs = [
    { name: 'Info.plist', source: env.INFOPLIST_FILE },
    { name: 'qualification.entitlements', source: env.CODE_SIGN_ENTITLEMENTS },
    ...jobs,
  ].map(({ name, source }) => ({
    name,
    source,
    sha256: createHash('sha256').update(plain(source)).digest('hex'),
  }));
  for (const job of jobs)
    requireInput(
      inputs.find((input) => input.name === job.name).sha256 === job.sha256,
    );
  requireInput(
    inputs.find((input) => input.name === 'Info.plist').sha256 ===
      checkedInfoHash,
  );
  requireInput(
    inputs.find((input) => input.name === 'qualification.entitlements')
      .sha256 === checkedEntitlementsHash,
  );
  const binding = {
    formatVersion: 1,
    files: Object.fromEntries(inputs.map(({ name, sha256 }) => [name, sha256])),
  };
  return {
    qualified,
    policyHash,
    jobs,
    inputs,
    qualificationInputsHash: createHash('sha256')
      .update(canonicalJson(binding))
      .digest('hex'),
  };
}
export function copyQualificationResources(options = {}) {
  const env = options.env ?? process.env;
  const plan = qualificationResourcePlan(options);
  if (options.expectedInputsHash !== undefined)
    requireInput(
      plan.qualified &&
        plan.qualificationInputsHash === options.expectedInputsHash,
    );
  requireInput(
    env.TARGET_BUILD_DIR &&
      env.UNLOCALIZED_RESOURCES_FOLDER_PATH &&
      !path.isAbsolute(env.UNLOCALIZED_RESOURCES_FOLDER_PATH) &&
      env.UNLOCALIZED_RESOURCES_FOLDER_PATH.split('/').every(
        (part) => part && part !== '.' && part !== '..',
      ),
  );
  const target = path.join(
    env.TARGET_BUILD_DIR,
    env.UNLOCALIZED_RESOURCES_FOLDER_PATH,
  );
  fs.mkdirSync(target, { recursive: true });
  for (const job of plan.jobs) {
    const destination = path.join(target, job.name);
    requireInput(
      !fs.existsSync(destination) ||
        !fs.lstatSync(destination).isSymbolicLink(),
    );
    fs.copyFileSync(job.source, destination);
    requireInput(
      createHash('sha256').update(plain(destination)).digest('hex') ===
        job.sha256 &&
        (!plan.inputs ||
          plan.inputs.find((input) => input.name === job.name).sha256 ===
            job.sha256),
    );
  }
  for (const input of plan.inputs ?? [])
    requireInput(
      createHash('sha256').update(plain(input.source)).digest('hex') ===
        input.sha256,
    );
  return {
    qualified: plan.qualified,
    policyHash: plan.policyHash,
    files: plan.jobs.map(({ name, sha256 }) => ({ name, sha256 })),
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(JSON.stringify(copyQualificationResources()));
