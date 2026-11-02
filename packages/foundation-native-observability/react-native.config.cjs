module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath:
          "import org.foundation.observability.FoundationNativeDiagnosticsPackage;",
        packageInstance: "new FoundationNativeDiagnosticsPackage()",
      },
      ios: {},
    },
  },
};
