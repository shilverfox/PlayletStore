module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath:
          "import org.foundation.lifecycle.FoundationLifecyclePackage;",
        packageInstance: "new FoundationLifecyclePackage()",
      },
      ios: {},
    },
  },
};
