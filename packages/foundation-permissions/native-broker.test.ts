import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
test('scanner authorization source routes through common platform broker',()=>{
 const a=read('apps/mobile/android/app/src/main/java/com/boilerplate/FoundationScanActivity.kt');
 const i=read('apps/mobile/ios/Boilerplate/FoundationScannerViewController.mm');
 const h=read('apps/harmony/harmony/entry/src/main/ets/foundation/FoundationDebug.ets');
 assert.match(a,/FoundationPermissionBroker.request\(this\)/);assert.doesNotMatch(a,/requestPermissions\(/);
 assert.match(i,/FoundationRequestCameraPermission\(/);assert.doesNotMatch(i,/requestAccessForMediaType/);
 assert.match(h,/FoundationPermissionBroker.request\(this.ctx.uiAbilityContext\)/);assert.doesNotMatch(h,/requestPermissionsFromUser\(/);
 const broker=read('apps/mobile/android/app/src/main/java/com/boilerplate/FoundationPermissionsPackage.kt');assert.match(broker,/code!=activeCode\|\|activityOwner\?\.get\(\)!==activity/);assert.match(broker,/finally\{FoundationPermissionBroker.release\(\)\}/);
});
