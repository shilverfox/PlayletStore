module.exports = {
  dependency: {
    platforms: {
      android: {
        sourceDir: './android',
        packageImportPath: 'import org.foundation.connectivity.FoundationConnectivityPackage;',
        packageInstance: 'new FoundationConnectivityPackage()',
      },
      ios: {},
    },
  },
};
