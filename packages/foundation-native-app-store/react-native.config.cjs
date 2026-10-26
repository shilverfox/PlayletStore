module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath:
          "import org.foundation.appstore.FoundationAppStorePackage;",
        packageInstance: "new FoundationAppStorePackage()",
      },
      ios: {},
    },
  },
};
