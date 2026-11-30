import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Card, Chip, GradientButton, Header, Screen, SectionTitle } from '@/components/ui';
import { Colors } from '@/constants/theme';
import { describeProfile } from '@/services/ai';
import { isExpoGo } from '@/services/proximity';
import { useApp } from '@/store/app-store';
import { confirmAction, notify, openPrivacyPolicy } from '@/utils/platform';

const RADII = [0.5, 1, 2, 5, 10];

export default function Profile() {
  const { user, profile, updateProfile, beginProfileEditing, thinking, logout, deleteAccount, locationGranted, enableLocation, enableBackgroundLocation, backgroundStatus, likedIds, dislikedIds } =
    useApp();
  const [deleting, setDeleting] = useState(false);
  const [openingAssistant, setOpeningAssistant] = useState(false);
  const l = profile.learned;
  const topOf = (rec: Record<string, number>) =>
    Object.entries(rec)
      .filter(([, w]) => w > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k);
  const learnedCities = topOf(l.cities);
  const learnedTypes = topOf(l.types);
  const learnedFeatures = topOf(l.features);
  const needs = describeProfile(profile).split(/ · |, | \/ /).filter(Boolean);

  const bgText =
    backgroundStatus === 'active'
      ? 'Active : vous serez alerté même application fermée.'
      : backgroundStatus === 'expo-go'
        ? 'Dans Expo Go, les alertes fonctionnent quand l’app est ouverte. La version installée (build) les envoie aussi app fermée.'
        : backgroundStatus === 'denied'
          ? 'Autorisez la localisation « Toujours » pour être alerté app fermée.'
          : 'Inactive';

  // Google Play exige cette explication dans l'app, juste avant la demande du système.
  async function allowBackgroundAlerts() {
    const accepted = await confirmAction(
      'Alertes app fermée',
      'Selix collecte votre position en arrière-plan, même lorsque l’application est fermée ou que vous ne l’utilisez pas, pour vous prévenir quand vous passez près d’un bien qui vous correspond. Votre position n’est pas enregistrée sur nos serveurs. Vous pouvez retirer cette autorisation à tout moment dans les réglages de votre téléphone.',
      'Continuer',
      'Pas maintenant',
      false,
    );
    if (accepted) await enableBackgroundLocation();
  }

  async function removeAccount() {
    const confirmed = await confirmAction(
      'Supprimer votre compte ?',
      'Votre compte, votre profil, vos conversations, vos likes et vos demandes de visite seront définitivement effacés. Cette action est irréversible.',
      'Supprimer',
    );
    if (!confirmed) return;
    setDeleting(true);
    try {
      await deleteAccount();
    } catch (e) {
      setDeleting(false);
      notify('Suppression impossible', e instanceof Error ? e.message : String(e));
    }
  }

  async function editWithAssistant() {
    if (openingAssistant || thinking) return;
    setOpeningAssistant(true);
    try {
      await beginProfileEditing();
      router.push('/assistant');
    } catch (error) {
      notify('Assistant indisponible', error instanceof Error ? error.message : String(error));
    } finally {
      setOpeningAssistant(false);
    }
  }

  return (
    <Screen>
      <Header title="Profil" />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
        <Card style={styles.userCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{user?.name.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{user?.name}</Text>
            <Text style={styles.meta}>{user?.email}</Text>
            {user?.phone ? <Text style={styles.meta}>{user.phone}</Text> : null}
          </View>
        </Card>

        <Card>
          <SectionTitle>Alertes de proximité</SectionTitle>
          <View style={styles.line}>
            <Text style={styles.lineText}>Me prévenir quand un bien qui me correspond est proche</Text>
            <Switch
              value={profile.notifyNearby}
              onValueChange={(v) => updateProfile({ notifyNearby: v })}
              trackColor={{ true: Colors.primary, false: Colors.border }}
            />
          </View>
          <Text style={[styles.meta, { marginTop: 12, marginBottom: 8 }]}>Rayon d’alerte</Text>
          <View style={styles.wrap}>
            {RADII.map((r) => (
              <Chip
                key={r}
                label={r < 1 ? `${r * 1000} m` : `${r} km`}
                active={profile.radiusKm === r}
                onPress={() => updateProfile({ radiusKm: r })}
              />
            ))}
          </View>
          <View style={[styles.status, { marginTop: 16 }]}>
            <Ionicons
              name={locationGranted ? 'checkmark-circle' : 'alert-circle'}
              size={18}
              color={locationGranted ? Colors.like : Colors.orange}
            />
            <Text style={styles.statusText}>
              Localisation {locationGranted ? 'activée' : 'désactivée'}
            </Text>
          </View>
          {locationGranted && (
            <View style={styles.status}>
              <Ionicons name="moon" size={16} color={Colors.textMuted} />
              <Text style={styles.statusText}>Arrière-plan : {bgText}</Text>
            </View>
          )}
          {!locationGranted && (
            <GradientButton label="Activer la localisation" icon="navigate" onPress={enableLocation} style={{ marginTop: 12 }} />
          )}
          {locationGranted && backgroundStatus === 'denied' && Platform.OS !== 'web' && (
            <GradientButton label="Activer les alertes app fermée" icon="notifications-outline" onPress={allowBackgroundAlerts} style={{ marginTop: 12 }} />
          )}
          {locationGranted && backgroundStatus === 'denied' && Platform.OS !== 'web' && (
            <GradientButton
              label="Ouvrir les réglages"
              variant="ghost"
              onPress={() => Linking.openSettings()}
              style={{ marginTop: 12 }}
            />
          )}
        </Card>

        <Card>
          <SectionTitle>Ce que l’IA a compris</SectionTitle>
          <Text style={styles.meta}>Vos besoins</Text>
          {needs.length > 0 ? (
            <View style={styles.pillList}>
              {needs.map((need, index) => <View key={`${need}-${index}`} style={styles.infoPill}><Text style={styles.infoPillText}>{need}</Text></View>)}
            </View>
          ) : <Text style={styles.value}>Pas encore précisés — parlez à l’assistant.</Text>}
          <Text style={[styles.meta, { marginTop: 12 }]}>Appris de vos swipes</Text>
          <View style={styles.swipeStats}>
            <View style={styles.swipeStat}>
              <Ionicons name="heart" size={18} color={Colors.like} />
              <Text style={styles.swipeStatCount}>{likedIds.size}</Text>
              <Text style={styles.swipeStatLabel}>aimé{likedIds.size > 1 ? 's' : ''}</Text>
            </View>
            <View style={styles.swipeStatDivider} />
            <View style={styles.swipeStat}>
              <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
              <Text style={styles.swipeStatCount}>{dislikedIds.size}</Text>
              <Text style={styles.swipeStatLabel}>non aimé{dislikedIds.size > 1 ? 's' : ''}</Text>
            </View>
          </View>
          <View style={[styles.pillList, styles.learnedPillList]}>
            {learnedCities.map((city) => <View key={`city-${city}`} style={styles.infoPill}><Text style={styles.infoPillText}>Ville : {city}</Text></View>)}
            {learnedTypes.map((type) => <View key={`type-${type}`} style={styles.infoPill}><Text style={styles.infoPillText}>Type : {type}</Text></View>)}
            {learnedFeatures.map((feature) => <View key={`feature-${feature}`} style={styles.infoPill}><Text style={styles.infoPillText}>Atout : {feature}</Text></View>)}
          </View>
          <GradientButton
            label="Modifier avec l’assistant"
            icon="sparkles"
            variant="ghost"
            style={{ marginTop: 14 }}
            disabled={openingAssistant || thinking}
            onPress={editWithAssistant}
          />
        </Card>

        {isExpoGo && (
          <Text style={[styles.meta, { textAlign: 'center' }]}>Mode aperçu Expo Go</Text>
        )}
        <GradientButton label="Se déconnecter" variant="ghost" icon="log-out-outline" onPress={logout} />
        <GradientButton label="Supprimer mon compte" variant="danger" icon="trash-outline" loading={deleting} onPress={removeAccount} />
        <Pressable accessibilityRole="link" onPress={openPrivacyPolicy} style={styles.privacyLink}>
          <Text style={styles.privacyLinkText}>Politique de confidentialité</Text>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  userCard: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 24, fontWeight: '800' },
  name: { color: '#fff', fontSize: 18, fontWeight: '700' },
  meta: { color: Colors.textMuted, fontSize: 13 },
  privacyLink: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 12 },
  privacyLinkText: { color: Colors.textMuted, fontSize: 15, textDecorationLine: 'underline', textAlign: 'center' },
  value: { color: Colors.text, fontSize: 14, marginTop: 4, lineHeight: 20 },
  pillList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  learnedPillList: { marginTop: 14 },
  infoPill: { maxWidth: '100%', paddingHorizontal: 13, paddingVertical: 8, borderRadius: 20, backgroundColor: 'rgba(139, 92, 246, 0.22)', borderWidth: 1, borderColor: 'rgba(190, 160, 255, 0.28)' },
  infoPillText: { color: '#F2E9FF', fontSize: 13, fontWeight: '600', lineHeight: 18 },
  swipeStats: { flexDirection: 'row', alignItems: 'center', width: '100%', marginTop: 8, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)' },
  swipeStat: { width: '50%', minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  swipeStatDivider: { position: 'absolute', left: '50%', top: 11, bottom: 11, width: 1, backgroundColor: 'rgba(255,255,255,0.16)' },
  swipeStatCount: { color: Colors.text, fontSize: 16, fontWeight: '700' },
  swipeStatLabel: { color: Colors.textMuted, fontSize: 13 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lineText: { flex: 1, color: Colors.text, fontSize: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  status: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 8 },
  statusText: { flex: 1, color: Colors.textMuted, fontSize: 13, lineHeight: 18 },
});
