import {createNativeBoot} from '../../packages/foundation-boot/src/index.ts';
// Run after the host component mounts and required native contracts answer.
// Debug A/B does not invent a production releaseId or report release health.
export async function markHarmonyHostReady(getNative) {
 const native=getNative('FoundationBoot');
 const boot=createNativeBoot(Object.freeze({getState:native.getState.bind(native),markHostReady:native.markHostReady.bind(native),beginRelease:native.beginRelease.bind(native),markRelease:native.markRelease.bind(native)}));
 const state=await boot.attach();if(state.recoveryRequired)throw Error('Native recovery required');
 const security=getNative('FoundationSecurity'),files=getNative('FoundationFiles'),network=getNative('FoundationNetwork');
 const digest=await security.sha256('foundation-host-bootstrap-v1');if(!/^[a-f0-9]{64}$/.test(digest))throw Error('Native digest contract invalid');
 await files.listChildren('staging');await network.cancelScope({moduleId:'foundation-bootstrap',sessionId:state.bootId});
 return boot.markHostReady();
}
