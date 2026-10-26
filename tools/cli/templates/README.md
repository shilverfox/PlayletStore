# Foundation SDK consumer

This directory contains application code and exact package dependencies only.
Configure your private npm registry, run `npm install`, then `npm start`.
For an unpublished local pilot, install the four tarballs produced by
`npm run delivery:pack` (core, network, sdk, cli) with `npm install --ignore-scripts <tarballs>`.

This verifies the platform-independent SDK. It does not contain an Android,
iOS or HarmonyOS host and does not claim native or device acceptance.
The network transport and capability response in this example are demonstration
boundaries, not a connection to a production service.
