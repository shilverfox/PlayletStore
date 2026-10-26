module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: 'import org.foundation.files.FoundationFilesPackage;',
        packageInstance: 'new FoundationFilesPackage()',
      },
      ios: {},
    },
  },
};
