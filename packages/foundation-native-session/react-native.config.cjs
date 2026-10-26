module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: "import org.foundation.session.FoundationSessionPackage;",
        packageInstance: "new FoundationSessionPackage()",
      },
      ios: {},
    },
  },
};
