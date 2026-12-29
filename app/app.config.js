// Clé Google Maps Android : obligatoire pour react-native-maps, sinon l'app plante à l'ouverture d'une carte.
// Elle vient de la variable EAS GOOGLE_MAPS_ANDROID_API_KEY, jamais du dépôt.
module.exports = ({ config }) => {
  const apiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  if (!apiKey) return config;
  return {
    ...config,
    android: { ...config.android, config: { ...config.android?.config, googleMaps: { apiKey } } },
  };
};
