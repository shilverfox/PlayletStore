module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath:
          "import org.foundation.permissions.FoundationPermissionsPackage;",
        packageInstance: "new FoundationPermissionsPackage()",
      },
      ios: {},
    },
  },
};
