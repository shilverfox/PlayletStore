# @foundation/cli

First public delivery pilot, version `0.1.0-next.0`.

`foundation create-consumer <new-directory>` creates a dependency-only SDK
consumer. It never installs dependencies, copies the Foundation repository,
or merges an existing directory. The destination parent must already exist.

The `create-consumer` name is deliberate: native app generation, autolinking,
application identities and native package extraction are subsequent milestones.
Use the existing `create-project.mjs` only for the documented legacy host.
