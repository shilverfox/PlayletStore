# Connectivity JS patch device fixture

This standalone acceptance page is copied into a temporary generated consumer. It is not a product template or a shipped capability file. It imports the actually installed public package, reads the real native Connectivity binding, and runs the three synchronous adapter regression scenarios on the device JavaScript engine. The event source is an ordinary synchronous Set of listeners, without Node APIs.

The acceptance runner writes `fixture-metadata.json` beside the page from the installed package version and SHA256 of `dist/index.js`. Preserve the installed tarball integrity and Metro bundle/source-map hashes separately; the displayed metadata alone is not provenance proof.

A pass requires Hermes, real native state and all three scenario assertions. FIFO expects both subscribers to see `[0,1]`; dispose expects one terminal per active subscriber and one removal; cancellation expects no queued delivery to a cancelled subscriber. These checks establish the JS fix on RN/Hermes. They do not establish a native binary upgrade, network race coverage or production deployment. Native archives may be reused only after verifying their native source inputs match the patch release.
