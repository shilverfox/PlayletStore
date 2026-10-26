module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: "import org.foundation.boot.FoundationBootPackage;",
        packageInstance: "new FoundationBootPackage()",
      },
      ios: {},
    },
  },
};
