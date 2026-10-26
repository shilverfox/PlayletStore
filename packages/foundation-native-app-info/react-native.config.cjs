module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath:
          "import org.foundation.appinfo.FoundationAppInfoPackage;",
        packageInstance: "new FoundationAppInfoPackage()",
      },
      ios: {},
    },
  },
};
