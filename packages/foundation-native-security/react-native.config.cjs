module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath:
          "import org.foundation.security.FoundationSecurityPackage;",
        packageInstance: "new FoundationSecurityPackage()",
      },
      ios: {},
    },
  },
};
