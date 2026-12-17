import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.yourname.vehicletracker',
  appName: 'Vehicle Tracker',
  webDir: 'out', // Still required, but ignored when server.url is set
  server: {
    url: 'https://vehicle-tracker-8f9z.vercel.app',
    cleartext: false, // Set to true only if using http://
  },
};

export default config;