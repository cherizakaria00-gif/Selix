// Clé Google Maps Android : obligatoire pour react-native-maps, sinon l'app plante à l'ouverture d'une carte.
// Sans clé, les cartes sont masquées sur Android (mapsAvailable dans src/components/maps.tsx).
// Elle vient de la variable EAS GOOGLE_MAPS_ANDROID_API_KEY, jamais du dépôt.
module.exports = ({ config }) => {
  const apiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  if (!apiKey) return config;
  return {
    ...config,
    extra: { ...config.extra, androidMaps: true },
    android: { ...config.android, config: { ...config.android?.config, googleMaps: { apiKey } } },
  };
};
