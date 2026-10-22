/** Always run the actual code-owned CLI. No environment-selectable CLI/skip. */
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {mergeModuleAssets, plainDirectory} = require('./merge-module-assets.cjs');
function buildModuleAssets(projectRoot, execute = spawnSync) {
  projectRoot = path.resolve(projectRoot);
  const temporaryRoot = path.join(projectRoot, '.module-build'), resourceRoot = path.join(projectRoot, 'harmony/entry/src/main/resources/rawfile');
  plainDirectory(projectRoot); plainDirectory(temporaryRoot); plainDirectory(resourceRoot);
  const staging = fs.mkdtempSync(path.join(temporaryRoot, 'asset-stage-'));
  try {
    const stages = ['base', 'a', 'b'].map((owner) => ({owner, directory:path.join(staging, owner)}));
    for (const stage of stages) {
      fs.mkdirSync(stage.directory, {mode:0o700});
      const result = execute(path.join(projectRoot, 'node_modules/.bin/react-native'), ['bundle-harmony', '--entry-file', 'modules/' + stage.owner + '.js',
        '--dev', 'false', '--config', 'metro.modules.config.js', '--bundle-output', 'harmony/entry/src/main/resources/rawfile/modules/' + stage.owner + '.bundle.js',
        '--assets-dest', stage.directory], {cwd:projectRoot, env:{...process.env, FOUNDATION_HARMONY_BUNDLE:stage.owner}, stdio:'inherit'});
      if (result.error || result.status !== 0) throw new Error('Harmony ' + stage.owner + ' bundle failed (' + (result.signal || result.status) + ')', {cause:result.error});
    }
    return mergeModuleAssets({stages, destination:path.join(resourceRoot, 'assets'), temporaryRoot, resourceRoot});
  } finally { fs.rmSync(staging, {recursive:true, force:true}); }
}
module.exports = {buildModuleAssets};
if (require.main === module) {
  try { console.log(JSON.stringify(buildModuleAssets(path.resolve(__dirname, '..')), null, 2)); }
  catch (error) { console.error(error); process.exitCode = 1; }
}
