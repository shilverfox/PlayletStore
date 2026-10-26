// Recover before the bundler reports a failed remote as a fatal native JS error.
module.exports = function moduleFallback() {
  return {
    name: 'foundation-module-fallback',
    errorLoadRemote({ id, lifecycle, from }) {
      if (lifecycle !== 'onLoad') return undefined;
      const fallback = {
        __esModule: true,
        default: function UnavailableModule() {
          const React = require('react');
          const { Text } = require('react-native');
          return React.createElement(
            Text,
            { accessibilityRole: 'alert' },
            `Module unavailable: ${id}. Check the module server and restart the app.`,
          );
        },
      };
      return from === 'build' ? () => fallback : fallback;
    },
  };
};
