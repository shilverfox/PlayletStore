module.exports = {
  dependency: {
    platforms: {
      android: {
        sourceDir: './android',
        packageImportPath: 'import org.foundation.image.FoundationImagePackage;',
        packageInstance: 'new FoundationImagePackage()',
      },
      ios: {},
    },
  },
};
