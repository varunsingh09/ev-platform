import type { ExpoConfig } from 'expo/config';

// Values come from .env in the project root. Only what is listed under "extra" ends up readable inside the app.
const env = process.env;
const brand = env.PUBLIC_BRAND_NAME || 'EV Platform';
const scheme = env.PUBLIC_APP_SCHEME || 'evplatform';
const appId = env.APP_ID || 'com.example.evplatform';
const apiUrl = env.PUBLIC_API_URL || 'http://localhost:3000';
const config: ExpoConfig = {
  name: brand, slug: 'ev-platform', scheme, version: env.APP_VERSION || '1.0.0', orientation: 'portrait', userInterfaceStyle: 'light',
  icon: './assets/icon.png',
  ios: { bundleIdentifier: appId, supportsTablet: true, infoPlist: { LSApplicationQueriesSchemes: ['tez', 'phonepe', 'paytmmp'], ITSAppUsesNonExemptEncryption: false } },
  android: { package: appId, adaptiveIcon: { foregroundImage: './assets/android-icon-foreground.png', backgroundColor: '#edf0f1' }, blockedPermissions: ['android.permission.RECORD_AUDIO'] },
  web: { favicon: './assets/favicon.png' },
  extra: { brand, scheme, apiUrl },
  plugins: [
    'expo-font', 'expo-sharing',
    ['expo-secure-store', { faceIDPermission: false }],
    ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 160, backgroundColor: '#edf0f1' }],
    ['expo-location', { locationWhenInUsePermission: 'Your location is used to show chargers near you.', locationAlwaysAndWhenInUsePermission: false, locationAlwaysPermission: false, motionUsagePermission: false }],
    ['expo-camera', { cameraPermission: 'The camera scans the QR code on a charger.', microphonePermission: false, recordAudioAndroid: false }],
    ['react-native-maps', { androidGoogleMapsApiKey: env.GOOGLE_MAPS_ANDROID_KEY }],
  ],
};
export default config;
