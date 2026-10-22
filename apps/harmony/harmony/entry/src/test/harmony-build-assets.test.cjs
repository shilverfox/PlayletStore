const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {mergeModuleAssets, relativeAssetPath} = require('../../../../tooling/merge-module-assets.cjs');
const {buildModuleAssets} = require('../../../../tooling/build-module-assets.cjs');
const {copyAssets} = require('../../../../node_modules/@react-native-oh/react-native-harmony-cli/dist/assetResolver.js');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'harmony-assets-test-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const resourceRoot = path.join(root, 'harmony/entry/src/main/resources/rawfile'), destination = path.join(resourceRoot, 'assets'), temporaryRoot = path.join(root, '.module-build');
  for (const directory of [destination, temporaryRoot, path.join(resourceRoot, 'modules')]) fs.mkdirSync(directory, {recursive:true});
  const stages = ['base', 'a', 'b'].map((owner) => ({owner, directory:path.join(temporaryRoot, owner)}));
  for (const stage of stages) fs.mkdirSync(stage.directory);
  return {root, resourceRoot, destination, temporaryRoot, stages};
}
function write(directory, relative, content) { const file = path.join(directory, relative); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, content); }
function contents(directory) {
  const output = {};
  function walk(current, prefix = '') {
    for (const name of fs.readdirSync(current).sort()) {
      const relative = prefix ? prefix + '/' + name : name, file = path.join(current, name);
      if (fs.lstatSync(file).isDirectory()) walk(file, relative); else output[relative] = fs.readFileSync(file).toString('hex');
    }
  }
  walk(directory); return output;
}
const noTransactions = (f) => assert.deepEqual(fs.readdirSync(f.temporaryRoot).filter((n) => n.startsWith('asset-commit-') || n.startsWith('asset-stage-')), []);

test('different module bytes at the same relative path fail before touching existing assets', (t) => {
  const f = fixture(t); write(f.destination, 'shared/p.png', 'original'); write(f.destination, 'unknown.keep', 'unknown');
  const before = contents(f.destination);
  write(f.stages[0].directory, 'shared/p.png', 'one'); write(f.stages[1].directory, 'shared/p.png', 'two');
  assert.throws(() => mergeModuleAssets(f), /Asset content conflict: shared\/p.png \(base:[a-f0-9]{64} <> a:[a-f0-9]{64}\)/);
  assert.deepEqual(contents(f.destination), before); noTransactions(f);
});
test('identical module bytes deduplicate with owners, exact old paths update and unknown assets survive', (t) => {
  const f = fixture(t); write(f.destination, 'shared/p.png', 'old'); write(f.destination, 'unknown.keep', 'unknown');
  fs.mkdirSync(path.join(f.destination, 'unknown-empty'));
  for (const stage of f.stages) write(stage.directory, 'shared/p.png', 'same');
  write(f.stages[2].directory, 'only-b.dat', 'b');
  const report = mergeModuleAssets(f);
  assert.equal(report.assets.length, 2); assert.deepEqual(report.assets.find((a) => a.relative === 'shared/p.png').owners, ['base', 'a', 'b']);
  assert.equal(fs.readFileSync(path.join(f.destination, 'shared/p.png'), 'utf8'), 'same');
  assert.equal(fs.readFileSync(path.join(f.destination, 'unknown.keep'), 'utf8'), 'unknown');
  assert.ok(fs.statSync(path.join(f.destination, 'unknown-empty')).isDirectory()); assert.equal(report.preservedExistingFiles, 1); noTransactions(f);
});
test('actual installed CLI copyAssets outputs feed real byte conflicts and identical-content deduplication', async (t) => {
  for (const different of [true, false]) {
    const f = fixture(t); write(f.destination, 'keep', 'original');
    for (const [index, stage] of f.stages.entries()) {
      const source = path.join(f.root, stage.owner + '.png'); fs.writeFileSync(source, different ? stage.owner : 'same');
      await copyAssets({info() {}, warn() {}}, [{httpServerLocation:'/assets/modules/shared',name:'sample',type:'png',scales:[1],files:[source]}], stage.directory);
      assert.equal(fs.readFileSync(path.join(stage.directory, 'modules/shared/sample.png'), 'utf8'), different ? stage.owner : 'same');
    }
    if (different) assert.throws(() => mergeModuleAssets(f), /Asset content conflict: modules\/shared\/sample.png/);
    else { const report = mergeModuleAssets(f); assert.deepEqual(report.assets[0].owners, ['base','a','b']); assert.equal(report.assets.length, 1); }
    assert.equal(fs.readFileSync(path.join(f.destination, 'keep'), 'utf8'), 'original'); noTransactions(f);
  }
});
test('incoming case/NFC/caseless aliases and directory aliases fail without publishing', (t) => {
  for (const [left, right] of [['Pic.png','pic.png'], ['é.png','e\u0301.png'], ['ß.png','SS.png'], ['Dir/left','dir/right']]) {
    const f = fixture(t); write(f.destination, 'keep', 'original'); const before = contents(f.destination);
    write(f.stages[0].directory, left, 'same'); write(f.stages[1].directory, right, 'same');
    assert.throws(() => mergeModuleAssets(f), /alias\/type conflict/); assert.deepEqual(contents(f.destination), before); noTransactions(f);
  }
});
test('existing paths participate in aliases and prefix/type conflicts', (t) => {
  for (const [oldPath, newPath] of [['Pic.png','pic.png'], ['é.png','e\u0301.png'], ['folder','folder/file'], ['folder/file','folder'], ['Dir/old','dir/new']]) {
    const f = fixture(t); write(f.destination, oldPath, 'original'); const before = contents(f.destination);
    write(f.stages[0].directory, newPath, 'new');
    assert.throws(() => mergeModuleAssets(f), /alias\/type conflict|prefix conflict/); assert.deepEqual(contents(f.destination), before); noTransactions(f);
  }
});
test('cross-module file/directory prefix conflicts reject before publishing', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original'); write(f.stages[0].directory, 'image', 'one'); write(f.stages[1].directory, 'image/nested', 'two');
  assert.throws(() => mergeModuleAssets(f), /alias\/type conflict|prefix conflict/); assert.deepEqual(contents(f.destination), {keep:Buffer.from('original').toString('hex')});
});
test('relative path guard rejects traversal, absolute, drive and alternate separator paths', () => {
  for (const value of ['../escape','a/../escape','/absolute','C:/outside','a\\outside','./x','a//b','a/','x\x00y','']) assert.throws(() => relativeAssetPath(value), /Unsafe asset relative path/);
  assert.equal(relativeAssetPath('module/images/a@2x.png'), 'module/images/a@2x.png');
});
test('source file/directory symlinks and symlinked stage ancestors are rejected', (t) => {
  for (const kind of ['file', 'directory', 'ancestor']) {
    const f = fixture(t); write(f.destination, 'keep', 'original'); write(f.root, 'outside/secret', 'outside');
    if (kind === 'ancestor') { const link = path.join(f.temporaryRoot, 'link'); fs.symlinkSync(path.join(f.temporaryRoot, 'base'), link); f.stages[0].directory = link; }
    else fs.symlinkSync(path.join(f.root, 'outside', kind === 'file' ? 'secret' : ''), path.join(f.stages[0].directory, 'link'));
    assert.throws(() => mergeModuleAssets(f), /symlink|plain directory/); assert.equal(fs.readFileSync(path.join(f.destination, 'keep'), 'utf8'), 'original'); noTransactions(f);
  }
});
test('destination members and destination ancestors cannot be symlinks', (t) => {
  for (const kind of ['member', 'destination', 'ancestor']) {
    const f = fixture(t); write(f.root, 'outside/secret', 'outside'); write(f.stages[0].directory, 'p.png', 'new');
    if (kind === 'member') fs.symlinkSync(path.join(f.root, 'outside/secret'), path.join(f.destination, 'link'));
    else if (kind === 'destination') { fs.rmdirSync(f.destination); fs.symlinkSync(path.join(f.root, 'outside'), f.destination); }
    else { const link = path.join(f.root, 'linked-resources'); fs.symlinkSync(f.resourceRoot, link); f.resourceRoot = link; f.destination = path.join(link, 'assets'); }
    assert.throws(() => mergeModuleAssets(f), /symlink|plain directory/); assert.equal(fs.readFileSync(path.join(f.root, 'outside/secret'), 'utf8'), 'outside'); noTransactions(f);
  }
});
test('nonregular asset types fail without reading a FIFO or altering assets', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original');
  const result = spawnSync('mkfifo', [path.join(f.stages[0].directory, 'pipe')]); assert.equal(result.status, 0);
  assert.throws(() => mergeModuleAssets(f), /ordinary file\/directory/); assert.equal(fs.readFileSync(path.join(f.destination, 'keep'), 'utf8'), 'original'); noTransactions(f);
});
test('staging/candidate roots inside rawfile and temporary root symlinks are rejected', (t) => {
  const f = fixture(t);
  assert.throws(() => mergeModuleAssets({...f, temporaryRoot:path.join(f.resourceRoot, 'temporary')}), /outside the rawfile/);
  assert.throws(() => mergeModuleAssets({...f, stages:[{owner:'base', directory:f.destination}]}), /outside the rawfile/);
  const link = path.join(f.root, 'linked-temp'); fs.symlinkSync(f.temporaryRoot, link);
  assert.throws(() => mergeModuleAssets({...f, temporaryRoot:link}), /plain directory/); noTransactions(f);
});
test('real candidate write failure leaves old assets intact and cleans private candidate', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original'); write(f.stages[0].directory, 'p.png', 'new'); const before = contents(f.destination);
  const originalWrite = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', function (file, ...args) {
    if (String(file).includes('asset-commit-')) throw Object.assign(Error('injected disk write failure'), {code:'ENOSPC'});
    return originalWrite.call(this, file, ...args);
  });
  assert.throws(() => mergeModuleAssets(f), /disk write failure/); assert.deepEqual(contents(f.destination), before); noTransactions(f);
});
test('real directory rename commit failure restores the original directory bytes', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original'); write(f.stages[0].directory, 'p.png', 'new'); const before = contents(f.destination);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', function (from, to) {
    if (path.basename(from) === 'candidate') throw Error('injected commit rename failure');
    return rename.call(this, from, to);
  });
  assert.throws(() => mergeModuleAssets(f), /commit rename failure/); assert.deepEqual(contents(f.destination), before); noTransactions(f);
});
test('rollback failure preserves the only old-byte backup and reports its actual path', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original'); write(f.stages[0].directory, 'p.png', 'new'); const before = contents(f.destination);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', function (from, to) {
    if (['candidate','backup'].includes(path.basename(from))) throw Error('injected unavailable destination');
    return rename.call(this, from, to);
  });
  let error; try { mergeModuleAssets(f); } catch (caught) { error = caught; }
  assert.match(error.message, /original bytes retained at/); assert.ok(error.backupPath);
  assert.deepEqual(contents(error.backupPath), before); assert.ok(!fs.existsSync(f.destination));
  assert.ok(fs.existsSync(path.join(path.dirname(error.backupPath), 'candidate')));
  assert.ok(!error.backupPath.startsWith(f.resourceRoot + path.sep));
});

// Spawn a real child fixture, preserving the production orchestration's argv,
// staging, exit-status handling and filesystem operations. Not a production CLI
// selector: the executable in buildModuleAssets remains code-owned.
function childRunner({failPart, collide = false} = {}) {
  return (executable, argv, options) => {
    assert.ok(executable.endsWith('node_modules/.bin/react-native')); assert.equal(argv[0], 'bundle-harmony');
    const owner = options.env.FOUNDATION_HARMONY_BUNDLE, assets = argv[argv.indexOf('--assets-dest') + 1];
    assert.ok(assets.includes(path.sep + '.module-build' + path.sep + 'asset-stage-'));
    const script = 'const fs=require("node:fs"),path=require("node:path");fs.writeFileSync(path.join(process.argv[1],"shared.png"),process.argv[2]);process.exit(Number(process.argv[3]));';
    return spawnSync(process.execPath, ['-e', script, assets, collide ? owner : 'same', owner === failPart ? '9' : '0'], {cwd:options.cwd});
  };
}
test('real child nonzero failure stops module orchestration, preserves assets and cleans staging', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original'); const before = contents(f.destination), called = [];
  const child = childRunner({failPart:'a'});
  assert.throws(() => buildModuleAssets(f.root, (...args) => { called.push(args[2].env.FOUNDATION_HARMONY_BUNDLE); return child(...args); }), /Harmony a bundle failed \(9\)/);
  assert.deepEqual(called, ['base','a']); assert.deepEqual(contents(f.destination), before); noTransactions(f);
});
test('orchestration propagates spawn errors/signals and merge collisions without publication', (t) => {
  for (const execute of [() => ({status:null,error:Error('spawn failure')}), () => ({status:null,signal:'SIGTERM'}), childRunner({collide:true})]) {
    const f = fixture(t); write(f.destination, 'keep', 'original'); const before = contents(f.destination);
    assert.throws(() => buildModuleAssets(f.root, execute), /bundle failed|Asset content conflict/);
    assert.deepEqual(contents(f.destination), before); noTransactions(f);
  }
});
test('real child success checks actual staged bytes, publishes one resource and a truthful owner report', (t) => {
  const f = fixture(t); write(f.destination, 'keep', 'original'); const report = buildModuleAssets(f.root, childRunner());
  assert.equal(report.assets.length, 1); assert.deepEqual(report.assets[0].owners, ['base','a','b']);
  assert.equal(fs.readFileSync(path.join(f.destination, 'shared.png'), 'utf8'), 'same');
  assert.equal(fs.readFileSync(path.join(f.destination, 'keep'), 'utf8'), 'original');
  assert.match(report.assets[0].sha256, /^[a-f0-9]{64}$/); assert.equal(report.assets[0].bytes, 4); noTransactions(f);
});
