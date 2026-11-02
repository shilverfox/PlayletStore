# @foundation/cli

SDK-only generator, version `0.1.0-next.2`. SDK versions come from its exact optional peer declarations; they do not follow the CLI version.

`foundation create-consumer <new-directory>` creates a dependency-only SDK
consumer. It never installs dependencies, copies the Foundation repository,
or merges an existing directory. The destination parent must already exist.

The `create-consumer` command generates an SDK-only Node entry, without a native host.
The legacy copy-based generator has been removed; use `@foundation/native-consumer` for native projects.
