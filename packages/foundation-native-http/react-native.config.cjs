module.exports = {
  dependency: {
    platforms: {
      android: {
        sourceDir: './android',
        packageImportPath: 'import org.foundation.http.FoundationNetworkPackage;',
        packageInstance: 'new FoundationNetworkPackage()',
      },
      ios: {},
    },
  },
};
