import Constants from 'expo-constants';
import { Platform } from 'react-native';

export { default as MapView, Circle, Marker } from 'react-native-maps';
export type { MapPressEvent, Region } from 'react-native-maps';
export type { default as MapHandle } from 'react-native-maps';

/** Sur Android, une carte sans clé Google Maps ferait planter l'app : voir app.config.js. */
export const mapsAvailable = Platform.OS !== 'android' || Constants.expoConfig?.extra?.androidMaps === true;
