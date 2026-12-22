// Expo's runtime initializes before index.js. Use React Native's real network transport.
process.env.EXPO_PUBLIC_USE_RN_FETCH ??= 'true';

const fs = require('fs');
const path = require('path');
const envFile = path.resolve(__dirname, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Extend assetExts with custom fonts if not already included
['ttf', 'otf', 'png', 'jpg'].forEach(ext => {
  if (!config.resolver.assetExts.includes(ext)) {
    config.resolver.assetExts.push(ext);
  }
});

config.resolver.blockList = [
  ...(Array.isArray(config.resolver.blockList) ? config.resolver.blockList : []),
  new RegExp(`^${path.resolve(__dirname, 'android').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'ios').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'apps/customer/node_modules').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'apps/api').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'apps/admin').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'supabase').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'downloaded_extracted').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'temp_export').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'dist').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, '.turbo').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'docs').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'scripts').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'security').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'data').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, 'otp_test_app').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
  new RegExp(`^${path.resolve(__dirname, '.git').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
];

config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, 'node_modules'),
];

config.resolver.extraNodeModules = new Proxy({}, {
  get: (target, name) => {
    if (typeof name !== 'string') return undefined;
    // Workspace aliases
    if (name === 'ws') return path.resolve(__dirname, 'src/shims/ws.js');
    if (name === 'socket.io-client') return path.resolve(__dirname, 'node_modules/socket.io-client/dist/socket.io.js');
    if (name === 'engine.io-client') return path.resolve(__dirname, 'node_modules/engine.io-client/build/cjs/index.js');
    if (name === '@serventica/design-system') return path.resolve(__dirname, 'packages/design-system/src');
    if (name === '@serventica/types') return path.resolve(__dirname, 'packages/types/src');
    if (name === '@serventica/config') return path.resolve(__dirname, 'packages/config/src');
    if (name === '@serventica/validation') return path.resolve(__dirname, 'packages/validation/src');
    if (name === '@serventica/api-client') return path.resolve(__dirname, 'packages/api-client/src');
    if (name === '@serventica/analytics') return path.resolve(__dirname, 'packages/analytics/src');
    if (name === '@serventica/utils') return path.resolve(__dirname, 'packages/utils/src');
    
    // Resolve from root node_modules
    return path.resolve(__dirname, 'node_modules', name);
  }
});

const originalResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Only redirect @rnmapbox/maps to mock shim on iOS (Expo Go without native Mapbox binary)
  // On Android, the native build (com.serventicaapp) contains full native Mapbox SDK binaries.
  if (platform === 'ios' && (moduleName === '@rnmapbox/maps' || moduleName.startsWith('@rnmapbox/maps/'))) {
    return {
      filePath: path.resolve(__dirname, 'src/shims/mapbox-mock.tsx'),
      type: 'sourceFile',
    };
  }

  // Intercept ExpoFontLoader on iOS to prevent "Cannot find native module 'ExpoFontLoader'"
  // when running in Expo Go without the native module compiled in
  if (platform === 'ios' && (
    moduleName === 'expo-font/build/ExpoFontLoader' ||
    moduleName === './ExpoFontLoader' ||
    moduleName.endsWith('/ExpoFontLoader') ||
    moduleName.endsWith('/ExpoFontLoader.js')
  )) {
    return {
      filePath: path.resolve(__dirname, 'src/shims/expo-font-loader.ts'),
      type: 'sourceFile',
    };
  }

  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;

