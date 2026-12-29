import { Ionicons } from '@expo/vector-icons';
import { Platform, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { IconName } from '@/components/ui';
import { Colors } from '@/constants/theme';

const TAB_BAR_HEIGHT = 84;
/** Hauteur utile sur Android, à laquelle s'ajoute la barre système (3 boutons ou gestes). */
const ANDROID_TAB_CONTENT_HEIGHT = 62;

const tabScreenOptions = {
  headerShown: false,
  // Clavier ouvert : la barre disparaît au lieu de rester entre le champ et le clavier.
  tabBarHideOnKeyboard: true,
  tabBarActiveTintColor: Colors.pink,
  tabBarInactiveTintColor: Colors.textFaint,
  tabBarStyle: {
    backgroundColor: '#0E0422',
    borderTopColor: Colors.border,
    height: TAB_BAR_HEIGHT,
    paddingTop: 8,
  },
  tabBarLabelStyle: { fontSize: 11, fontWeight: '600' as const },
  sceneStyle: { backgroundColor: Colors.bg },
};

/** Android affiche l'app sous la barre système : sans cette marge, les libellés seraient masqués. */
export function useTabScreenOptions() {
  const { bottom } = useSafeAreaInsets();
  if (Platform.OS !== 'android') return tabScreenOptions;
  return {
    ...tabScreenOptions,
    tabBarStyle: { ...tabScreenOptions.tabBarStyle, height: ANDROID_TAB_CONTENT_HEIGHT + bottom },
  };
}

export function tabIcon(name: IconName) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} size={size} color={color as string} />;
  };
}
