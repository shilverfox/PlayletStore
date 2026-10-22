import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeBytes,
  decodeBytes,
  createNativeFileAdapter,
} from "./src/native.ts";
test("binary encoding round-trips all byte values and tail sizes", () => {
  for (const count of [0, 1, 2, 3, 255, 256]) {
    const bytes = Uint8Array.from({ length: count }, (_, i) => i % 256);
    assert.deepEqual(decodeBytes(encodeBytes(bytes)), bytes);
  }
  assert.throws(() => decodeBytes("!!!!"), /Invalid/);
});
test("adapter enforces byte boundary before native call", async () => {
  let calls = 0;
  const binding = {
    writeBase64: async () => {
      calls++;
    },
    readBase64: async () => "",
    remove: async () => {},
    commit: async () => {},
    list: async () => [],
    freeBytes: async () => 100,
  };
  const adapter = createNativeFileAdapter(binding);
  await assert.rejects(adapter.write("a", new Uint8Array(1048577)), /limit/);
  await assert.rejects(adapter.write("../a", new Uint8Array()), /invalid-path/);
  assert.equal(calls, 0);
});
test("adapter rejects escaped inventory and invalid space", async () => {
  const binding = {
    writeBase64: async () => {},
    readBase64: async () => "",
    remove: async () => {},
    commit: async () => {},
    list: async () => [{ path: "other/file", size: 1 }],
    freeBytes: async () => -1,
  };
  const adapter = createNativeFileAdapter(binding);
  await assert.rejects(adapter.list("allowed"), /Invalid/);
  await assert.rejects(adapter.freeBytes(), /Invalid/);
});

test('small-file codec supports exact 1MiB and rejects an oversized native read',async()=>{
 const bytes=new Uint8Array(1048576);assert.equal(decodeBytes(encodeBytes(bytes)).length,bytes.length);
 const adapter=createNativeFileAdapter({writeBase64:async()=>{},readBase64:async()=>encodeBytes(new Uint8Array(1048578)),remove:async()=>{},commit:async()=>{},list:async()=>[],freeBytes:async()=>100});
 await assert.rejects(adapter.read('file.bin'),/Small-file limit/);
});
