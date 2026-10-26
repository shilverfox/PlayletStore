import test from "node:test";
import assert from "node:assert/strict";
import {
  createImageIdentityCleanup,
  type ImageIdentityBinding,
} from "./src/identity-cleanup.ts";

test("legacy native image bindings without capabilities reject with the public unsupported error", () => {
  let legacyClears = 0;
  for (const binding of [
    undefined,
    null,
    {
      clearPrivate: () => {
        legacyClears++;
      },
    },
    { capabilities: null },
    { capabilities: { durableIdentityCleanup: 1 } },
  ]) {
    assert.throws(
      () =>
        createImageIdentityCleanup(binding as unknown as ImageIdentityBinding),
      { message: "E_IMAGE_IDENTITY_UNSUPPORTED" },
    );
  }
  assert.equal(legacyClears, 0);
});
