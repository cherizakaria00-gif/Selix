import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView, BlurView } from 'expo-blur';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, BackHandler, KeyboardAvoidingView, LayoutAnimation, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, UIManager, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PropertyRow } from '@/components/property-card';
import { SupportAudio } from '@/components/support-audio';
import { Header, Screen } from '@/components/ui';
import { Colors } from '@/constants/theme';
import * as api from '@/services/api';
import { useApp } from '@/store/app-store';
import type { ChatMessage, Profile, PropertyType, Transaction } from '@/types';

const HEADER_BLUR_INTENSITY = 35;
const CLAIM_TAKEN_MESSAGE = 'Demande déjà prise en charge ou indisponible.';

export default function Urgent() {
  const { user, properties } = useApp();
  const insets = useSafeAreaInsets();
  const [requests, setRequests] = useState<api.SupportRequest[]>([]);
  const [current, setCurrent] = useState<api.SupportRequest | null>(null);
  const [messages, setMessages] = useState<api.SupportMessage[]>([]);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [text, setText] = useState('');
  const [city, setCity] = useState('');
  const [kind, setKind] = useState('');
  const [max, setMax] = useState('');
  const [transaction, setTransaction] = useState('');
  const [bedrooms, setBedrooms] = useState('');
  const [feature, setFeature] = useState('');
  const [customFeature, setCustomFeature] = useState(false);
  const [customFeatureInput, setCustomFeatureInput] = useState('');
  const [openFilter, setOpenFilter] = useState<'kind' | 'transaction' | 'feature' | 'profileKind' | 'profileTransaction' | 'profileFeature' | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [profileCity, setProfileCity] = useState('');
  const [profileDistrict, setProfileDistrict] = useState('');
  const [profileType, setProfileType] = useState('');
  const [profileTransaction, setProfileTransaction] = useState('');
  const [profileMinBudget, setProfileMinBudget] = useState('');
  const [profileBudget, setProfileBudget] = useState('');
  const [profileBedrooms, setProfileBedrooms] = useState('');
  const [profileFeatures, setProfileFeatures] = useState('');
  const [profileCustomFeature, setProfileCustomFeature] = useState('');
  const [showProfileCustomFeature, setShowProfileCustomFeature] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<'properties' | 'profile' | null>(null);
  const [sending, setSending] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(54);
  const conversationScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const blurTarget = useRef<ComponentRef<typeof View>>(null);
  const messagesBlurTarget = useRef<ComponentRef<typeof View>>(null);
  const closeAnimation = useRef(new Animated.Value(0)).current;
  const removalAnimation = useRef(new Animated.Value(1)).current;
  const claimNoticeOpacity = useRef(new Animated.Value(1)).current;
  const closingId = useRef<string | null>(null);
  const [closingRequestId, setClosingRequestId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const closeHovered = useRef(false);
  const animateClose = (active: boolean) => {
    Animated.timing(closeAnimation, { toValue: active ? 1 : 0, duration: 180, useNativeDriver: false }).start();
  };
  useEffect(() => {
    if (error !== CLAIM_TAKEN_MESSAGE) return;
    claimNoticeOpacity.setValue(1);
    const timer = setTimeout(() => {
      Animated.timing(claimNoticeOpacity, { toValue: 0, duration: 450, useNativeDriver: true }).start(({ finished }) => {
        if (finished) setError((previous) => previous === CLAIM_TAKEN_MESSAGE ? '' : previous);
      });
    }, 4000);
    return () => { clearTimeout(timer); claimNoticeOpacity.stopAnimation(); };
  }, [error, claimNoticeOpacity]);
  useEffect(() => {
    if (!modal) { setOpenFilter(null); return; }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setModal(null);
      return true;
    });
    return () => subscription.remove();
  }, [modal]);

  // Ancien comportement : setRequests(await api.getSupportRequests()) affichait aussi les demandes clôturées.
  const refreshList = useCallback(async () => {
    const result = await api.getSupportRequests();
    setRequests((previous) => {
      const openRequests = result.filter((request) => request.status !== 'closed' && request.id !== closingId.current);
      const removing = previous.find((request) => request.id === closingId.current);
      return removing ? [...openRequests, removing] : openRequests;
    });
  }, []);
  useEffect(() => {
    if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
  }, []);
  async function closeRequest() {
    if (!current || closing) return;
    const request = current;
    setClosing(true);
    try {
      await api.closeSupportRequest(request.id);
      closingId.current = request.id;
      removalAnimation.setValue(1);
      setRequests((previous) => previous.some((item) => item.id === request.id) ? previous : [request, ...previous]);
      setClosingRequestId(request.id);
      setCurrent(null);
      requestAnimationFrame(() => Animated.timing(removalAnimation, { toValue: 0, duration: 350, useNativeDriver: true }).start(() => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setRequests((previous) => previous.filter((item) => item.id !== request.id));
        closingId.current = null;
        setClosingRequestId(null);
        void refreshList().catch((error) => setError(String(error)));
      }));
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setClosing(false); }
  }
  useEffect(() => {
    const refresh = () => { void refreshList().catch((e) => setError(String(e))); };
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => clearInterval(timer);
  }, [refreshList]);
  useEffect(() => {
    if (!current || current.status !== 'active') return;
    // Ancien comportement : seule la conversation de support était actualisée.
    // const refresh = () => { void api.getSupportMessages(current.id).then(setMessages).catch((e) => setError(String(e))); };
    const refresh = () => { void Promise.all([api.getSupportMessages(current.id), api.getSupportHistory(current.id)])
      .then(([nextMessages, nextHistory]) => { setMessages(nextMessages); setHistory(nextHistory); })
      .catch((e) => setError(String(e))); };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [current]);

  async function open(r: api.SupportRequest) {
    try {
      setError('');
      // Ancien appel : une erreur 409 affichait aussi la méthode et l'adresse HTTP.
      // const claimed = r.status === 'waiting' ? { ...await api.claimSupportRequest(r.id), client_name: r.client_name } : r;
      let claimed = r;
      if (r.status === 'waiting') {
        try {
          claimed = { ...await api.claimSupportRequest(r.id), client_name: r.client_name };
        } catch (error) {
          if (error instanceof api.ApiError && error.status === 409) {
            setError(CLAIM_TAKEN_MESSAGE);
            void refreshList().catch(() => {});
            return;
          }
          throw error;
        }
      }
      const canEdit = claimed.assigned_to === user?.id && claimed.status === 'active';
      const [h, m, p] = await Promise.all([
        api.getSupportHistory(claimed.id), api.getSupportMessages(claimed.id), canEdit ? api.getSupportProfile(claimed.id) : Promise.resolve(null),
      ]);
      setHistory(h); setMessages(m); setProfile(p); setCurrent(claimed);
      setProfileCity((p?.cities ?? []).join(', ')); setProfileDistrict((p?.districts ?? []).join(', '));
      setProfileType((p?.types ?? []).join(', ')); setProfileTransaction(p?.transaction ?? '');
      setProfileMinBudget(p?.budgetMin?.toString() ?? ''); setProfileBudget(p?.budgetMax?.toString() ?? '');
      setProfileBedrooms(p?.bedroomsMin?.toString() ?? ''); setProfileFeatures((p?.mustHave ?? []).join(', '));
      setProfileCustomFeature(''); setShowProfileCustomFeature(false);
      await refreshList();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function send() {
    if (!current || sending || (!text.trim() && !selection.length)) return;
    setSending(true);
    try {
      setMessages(await api.sendSupportMessage(current.id, text.trim(), selection));
      // Ancien comportement : les filtres restaient remplis après l'envoi des annonces.
      if (selection.length > 0) {
        setCity(''); setKind(''); setMax(''); setTransaction(''); setBedrooms(''); setFeature('');
        setCustomFeature(false); setCustomFeatureInput(''); setOpenFilter(null);
      }
      setText(''); setSelection([]); setError(''); setModal(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSending(false); }
  }

  async function saveProfile() {
    if (!current || !profile) return;
    if (showProfileCustomFeature && profileCustomFeature.trim()) {
      setError('Appuyez sur Ajouter pour inclure cet équipement avant d’enregistrer.');
      return;
    }
    const types = profileType.split(',').map((v) => v.trim()).filter(Boolean);
    if (types.some((v) => !['appartement', 'studio', 'villa', 'riad', 'bureau', 'terrain'].includes(v))) {
      setError('Types admis : appartement, studio, villa, riad, bureau, terrain.'); return;
    }
    if (profileTransaction && !['achat', 'location'].includes(profileTransaction)) {
      setError('Transaction : achat ou location.'); return;
    }
    if ((profileBudget && (!Number.isFinite(Number(profileBudget)) || Number(profileBudget) < 0))
      || (profileMinBudget && (!Number.isFinite(Number(profileMinBudget)) || Number(profileMinBudget) < 0))
      || (profileBedrooms && (!Number.isInteger(Number(profileBedrooms)) || Number(profileBedrooms) < 0))) {
      setError('Budget ou nombre de chambres invalide.'); return;
    }
    try {
      const patch: import('@/types').SearchCriteria = {};
      const cities = profileCity.split(',').map((v) => v.trim()).filter(Boolean);
      const districts = profileDistrict.split(',').map((v) => v.trim()).filter(Boolean);
      const features = profileFeatures.split(',').map((v) => v.trim()).filter(Boolean);
      if (JSON.stringify(cities) !== JSON.stringify(profile.cities ?? [])) patch.cities = cities;
      if (JSON.stringify(districts) !== JSON.stringify(profile.districts ?? []) || (patch.cities && districts.length)) patch.districts = districts;
      if (JSON.stringify(types) !== JSON.stringify(profile.types ?? [])) patch.types = types as PropertyType[];
      if (profileTransaction !== (profile.transaction ?? '')) patch.transaction = (profileTransaction || null) as Transaction | null;
      if (profileMinBudget !== (profile.budgetMin?.toString() ?? '')) patch.budgetMin = profileMinBudget ? Number(profileMinBudget) : null;
      if (profileBudget !== (profile.budgetMax?.toString() ?? '')) patch.budgetMax = profileBudget ? Number(profileBudget) : null;
      if (profileBedrooms !== (profile.bedroomsMin?.toString() ?? '')) patch.bedroomsMin = profileBedrooms ? Number(profileBedrooms) : null;
      if (JSON.stringify(features) !== JSON.stringify(profile.mustHave ?? [])) {
        patch.mustHave = features;
        patch.removeMustHave = (profile.mustHave ?? []).filter((v) => !features.includes(v));
      }
      if (!Object.keys(patch).length) { setModal(null); return; }
      setProfile(await api.updateSupportProfile(current.id, patch)); setError(''); setModal(null);
      setNotice('Profil enregistré.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  /* Ancien filtre : les espaces aux extrémités étaient pris en compte.
  const filtered = properties.filter((p) => p.status === 'disponible'
    && (!p.approval || p.approval === 'validé')
    && (!city || p.city.toLowerCase().includes(city.toLowerCase()))
    && (!kind || p.type.toLowerCase().includes(kind.toLowerCase()))
    && (!max || p.price <= Number(max))
    && (!transaction || p.transaction.toLowerCase().includes(transaction.toLowerCase()))
    && (!bedrooms || p.bedrooms >= Number(bedrooms))
    && (!feature || p.features.some((f) => f.toLowerCase().includes(feature.toLowerCase()))));
  */
  const normalizeFilter = (value: string) => value.trim().toLowerCase();
  const cityFilter = normalizeFilter(city);
  const kindFilter = normalizeFilter(kind);
  const transactionFilter = normalizeFilter(transaction);
  // Ancien filtre : const featureFilter = normalizeFilter(feature);
  const featureFilters = feature.split(',').map(normalizeFilter).filter(Boolean);
  const maxFilter = max.trim();
  const bedroomsFilter = bedrooms.trim();
  const filtered = properties.filter((p) => p.status === 'disponible'
    && (!p.approval || p.approval === 'validé')
    && (!cityFilter || normalizeFilter(p.city).includes(cityFilter))
    && (!kindFilter || normalizeFilter(p.type).includes(kindFilter))
    && (!maxFilter || p.price <= Number(maxFilter))
    && (!transactionFilter || normalizeFilter(p.transaction).includes(transactionFilter))
    && (!bedroomsFilter || p.bedrooms >= Number(bedroomsFilter))
    // Ancien filtre : !featureFilter || p.features.some((f) => normalizeFilter(f).includes(featureFilter))
    && featureFilters.every((wanted) => p.features.some((f) => normalizeFilter(f).includes(wanted))));

  /* Ancienne interface : formulaire et annonces affichés dans le fil de messages.
  return <Screen><Header title="Messages urgents" /><ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
    {!!error && <Text style={{ color: '#ff8888' }}>{error}</Text>}
    {!current ? requests.map((r) => <Pressable key={r.id} style={buttonStyle} onPress={() => { void open(r); }}>
      <Text style={labelStyle}>{r.client_name ?? 'Client'} · {r.status === 'waiting' ? 'À prendre en charge' : r.status}</Text>
      <Text style={labelStyle}>{r.reason === 'unclear_audio' ? 'Clarification audio' : 'Assistant indisponible'}</Text>
    </Pressable>) : <>
      <Pressable style={buttonStyle} onPress={() => { setCurrent(null); setSelection([]); }}><Text style={labelStyle}>Retour aux demandes</Text></Pressable>
      <Text style={labelStyle}>Historique de l’assistant</Text>
      {history.map((m, i) => <Text key={i} style={labelStyle}>{m.role === 'user' ? 'Client' : 'Assistant'} : {m.text}</Text>)}
      <Text style={labelStyle}>Conversation avec le commercial</Text>
      {messages.map((m) => <Text key={m.id} style={labelStyle}>{m.sender_role === 'user' ? 'Client' : 'Commercial'} : {m.text} {m.property_ids.join(', ')}</Text>)}
      {current.assigned_to === user?.id && current.status === 'active' ? <>
      <TextInput style={inputStyle} placeholder="Votre réponse" placeholderTextColor="#aaa" value={text} onChangeText={setText} multiline />
      <Pressable style={buttonStyle} onPress={() => { void send(); }}><Text style={labelStyle}>Envoyer la réponse et les biens sélectionnés ({selection.length}/3)</Text></Pressable>
      <Text style={labelStyle}>Chercher des annonces à joindre</Text>
      <TextInput style={inputStyle} placeholder="Ville" placeholderTextColor="#aaa" value={city} onChangeText={setCity} />
      <TextInput style={inputStyle} placeholder="Type : villa, studio…" placeholderTextColor="#aaa" value={kind} onChangeText={setKind} />
      <TextInput style={inputStyle} placeholder="Prix maximum" placeholderTextColor="#aaa" keyboardType="numeric" value={max} onChangeText={setMax} />
      <TextInput style={inputStyle} placeholder="achat ou location" placeholderTextColor="#aaa" value={transaction} onChangeText={setTransaction} />
      <TextInput style={inputStyle} placeholder="Chambres minimum" placeholderTextColor="#aaa" keyboardType="numeric" value={bedrooms} onChangeText={setBedrooms} />
      <TextInput style={inputStyle} placeholder="Équipement" placeholderTextColor="#aaa" value={feature} onChangeText={setFeature} />
      {filtered.map((p) => <Pressable key={p.id} onPress={() => setSelection((s) => s.includes(p.id) ? s.filter((id) => id !== p.id) : s.length < 3 ? [...s, p.id] : s)}>
        <Text style={labelStyle}>{selection.includes(p.id) ? '☑' : '☐'} {p.title} · {p.city} · {p.price} DH</Text>
      </Pressable>)}
      <Text style={labelStyle}>Profil : modifier uniquement sur demande du client</Text>
      <TextInput style={inputStyle} placeholder="Villes, séparées par des virgules" placeholderTextColor="#aaa" value={profileCity} onChangeText={setProfileCity} />
      <TextInput style={inputStyle} placeholder="Quartiers, séparés par des virgules" placeholderTextColor="#aaa" value={profileDistrict} onChangeText={setProfileDistrict} />
      <TextInput style={inputStyle} placeholder="Types, séparés par des virgules" placeholderTextColor="#aaa" value={profileType} onChangeText={setProfileType} />
      <TextInput style={inputStyle} placeholder="achat ou location" placeholderTextColor="#aaa" value={profileTransaction} onChangeText={setProfileTransaction} />
      <TextInput style={inputStyle} placeholder="Budget minimum" placeholderTextColor="#aaa" keyboardType="numeric" value={profileMinBudget} onChangeText={setProfileMinBudget} />
      <TextInput style={inputStyle} placeholder="Budget maximum" placeholderTextColor="#aaa" keyboardType="numeric" value={profileBudget} onChangeText={setProfileBudget} />
      <TextInput style={inputStyle} placeholder="Chambres minimum" placeholderTextColor="#aaa" keyboardType="numeric" value={profileBedrooms} onChangeText={setProfileBedrooms} />
      <TextInput style={inputStyle} placeholder="Équipements, séparés par des virgules" placeholderTextColor="#aaa" value={profileFeatures} onChangeText={setProfileFeatures} />
      <Pressable style={buttonStyle} onPress={() => { void saveProfile(); }}><Text style={labelStyle}>Enregistrer les changements du profil</Text></Pressable>
      <Pressable style={buttonStyle} onPress={() => { void api.closeSupportRequest(current.id).then(() => { setCurrent(null); return refreshList(); }).catch((e) => setError(String(e))); }}><Text style={labelStyle}>Clôturer la demande</Text></Pressable>
      </> : <Text style={labelStyle}>Cette demande est suivie par un autre conseiller ou clôturée.</Text>}
    </>}
    {!current && requests.length === 0 && <Text style={labelStyle}>Aucune demande pour le moment.</Text>}
  </ScrollView></Screen>;
  */

  const canHandle = Boolean(current && current.assigned_to === user?.id && current.status === 'active');
  // Ancien affichage : l'historique IA était affiché en bloc avant les messages de la demande.
  // const shownHistory = history.filter((item, index) => item.role !== 'user' || !messages[0] || item.text.trim() !== messages[0].text.trim() || index < history.length - 3);
  const firstSupportMessage = messages[0];
  const duplicateIndex = firstSupportMessage?.sender_role === 'user' && firstSupportMessage.text.trim()
    ? history.findIndex((item) => item.role === 'user' && item.text.trim() === firstSupportMessage.text.trim()
      && item.at > 0 && Math.abs(item.at - Number(firstSupportMessage.created_at)) <= 120000)
    : -1;
  const duplicateHasAudio = duplicateIndex >= 0 && !!history[duplicateIndex].audioId;
  const conversationMessages = [
    ...history.filter((_, index) => index !== duplicateIndex || duplicateHasAudio).map((item, index) => ({
      key: `history-${item.id ?? index}`, role: item.role, text: item.text,
      propertyIds: item.propertyIds, audioId: item.audioId, at: Number(item.at), showTime: false,
    })),
    ...messages.filter((_, index) => index !== 0 || !duplicateHasAudio).map((item) => ({
      key: `support-${item.id}`, role: item.sender_role === 'user' ? 'user' : 'assistant',
      text: item.text, propertyIds: item.property_ids, audioId: item.audio_id ?? undefined, at: Number(item.created_at), showTime: true,
    })),
  ].sort((a, b) => a.at - b.at);
  const dateParts = (timestamp: number | string) => {
    const d = new Date(Number(timestamp));
    if (Number.isNaN(d.getTime())) return { date: '', time: '' };
    return {
      time: d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
      date: d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }),
    };
  };
  const renderProperties = (ids: string[] | undefined) => (ids ?? []).map((id) => {
    const property = properties.find((p) => p.id === id);
    return property ? <PropertyRow key={id} property={property} /> : null;
  });
  const profileField = (label: string, value: string, onChangeText: (value: string) => void, numeric = false) => (
    <View style={styles.fieldGroup}>
      <Text style={styles.floatingLabel} numberOfLines={1}>{label}</Text>
      <View style={styles.fieldFrame}>
        <TextInput style={styles.field} value={value} onChangeText={onChangeText}
          accessibilityLabel={label} selectionColor="#E8D6FF" keyboardType={numeric ? 'numeric' : 'default'} />
      </View>
    </View>
  );
  const featureOptions = Array.from(new Map(
    properties.flatMap((property) => property.features)
      .map((item) => item.trim()).filter(Boolean)
      .map((item) => [item.toLocaleLowerCase(), item] as const),
  ).values()).sort((a, b) => a.localeCompare(b, 'fr'));
  const dropdownField = (
    name: 'kind' | 'transaction' | 'feature' | 'profileKind' | 'profileTransaction' | 'profileFeature', label: string, value: string,
    options: { value: string; label: string }[], onChange: (value: string) => void,
  ) => (
    <View style={styles.fieldGroup}>
      <Text style={styles.floatingLabel}>{label}</Text>
      <Pressable style={[styles.fieldFrame, styles.selectField]} accessibilityRole="button"
        accessibilityLabel={`${label} : ${options.find((option) => option.value === value)?.label ?? 'Tous'}`}
        accessibilityState={{ expanded: openFilter === name }}
        onPress={() => setOpenFilter((currentFilter) => currentFilter === name ? null : name)}>
        <Text style={styles.selectText}>{options.find((option) => option.value === value)?.label ?? 'Tous'}</Text>
        <Ionicons name={openFilter === name ? 'chevron-up' : 'chevron-down'} size={18} color="#fff" />
      </Pressable>
      {openFilter === name && <View style={styles.selectOptions}>
        {options.map((option) => <Pressable key={option.value} style={styles.selectOption}
          accessibilityRole="button" accessibilityState={{ selected: option.value === value }}
          onPress={() => { onChange(option.value); setOpenFilter(null); }}>
          <Text style={styles.selectText}>{option.label}</Text>
          {option.value === value && <Ionicons name="checkmark" size={18} color={Colors.pink} />}
        </Pressable>)}
      </View>}
    </View>
  );
  const multiDropdownField = (
    name: 'profileKind' | 'profileFeature' | 'feature', label: string, value: string,
    options: { value: string; label: string }[], onChange: (value: string) => void,
  ) => {
    const selected = value.split(',').map((item) => item.trim()).filter(Boolean);
    const contains = (item: string) => selected.some((entry) => entry.toLocaleLowerCase() === item.toLocaleLowerCase());
    return <View style={styles.fieldGroup}>
      <Text style={styles.floatingLabel}>{label}</Text>
      <Pressable style={[styles.fieldFrame, styles.selectField]} accessibilityRole="button"
        accessibilityLabel={`${label} : ${selected.join(', ') || 'Aucun'}`}
        accessibilityState={{ expanded: openFilter === name }}
        onPress={() => setOpenFilter((currentFilter) => currentFilter === name ? null : name)}>
        <Text style={styles.selectText} numberOfLines={2}>{selected.join(', ') || 'Aucun'}</Text>
        <Ionicons name={openFilter === name ? 'chevron-up' : 'chevron-down'} size={18} color="#fff" />
      </Pressable>
      {openFilter === name && <View style={styles.selectOptions}>
        {options.map((option) => <Pressable key={option.value} style={styles.selectOption} accessibilityRole="checkbox"
          accessibilityState={{ checked: contains(option.value) }} onPress={() => onChange((contains(option.value)
            ? selected.filter((item) => item.toLocaleLowerCase() !== option.value.toLocaleLowerCase())
            : [...selected, option.value]).join(', '))}>
          <Text style={styles.selectText}>{option.label}</Text>
          <Ionicons name={contains(option.value) ? 'checkbox' : 'square-outline'} size={20} color={contains(option.value) ? Colors.pink : '#fff'} />
        </Pressable>)}
        {(name === 'profileFeature' || name === 'feature') && <Pressable style={styles.selectOption} accessibilityRole="button"
          onPress={() => { if (name === 'feature') setCustomFeature(true); else setShowProfileCustomFeature(true); setOpenFilter(null); }}>
          <Text style={styles.selectText}>Ajouter un autre équipement…</Text>
          <Ionicons name="add" size={20} color="#fff" />
        </Pressable>}
      </View>}
    </View>;
  };

  return (
    <Screen edges={[]} style={Platform.OS === 'web' ? styles.webScreen : undefined}>
      <BlurTargetView ref={blurTarget} style={styles.blurTarget}>
      {!current && <View style={{ paddingTop: insets.top }}><Header title="Messages urgents" /></View>}
      {!current ? (
        <ScrollView contentContainerStyle={styles.requestList}>
          {!!error && (error === CLAIM_TAKEN_MESSAGE
            ? <Animated.Text style={[styles.error, { opacity: claimNoticeOpacity }]}>{error}</Animated.Text>
            : <Text style={styles.error}>{error}</Text>)}
          {requests.map((r) => {
            const when = dateParts(r.updated_at);
            return (
              <Animated.View key={r.id} style={r.id === closingRequestId ? { opacity: removalAnimation, transform: [{ scale: removalAnimation.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] } : undefined}>
              <Pressable disabled={r.id === closingRequestId} style={[styles.requestCard, { borderLeftColor: r.reason === 'unclear_audio' ? Colors.gold : Colors.primary }]} onPress={() => { void open(r); }}>
                <View style={styles.requestMain}>
                  <Text style={styles.requestTitle}>{r.reason === 'unclear_audio' ? 'Clarification audio' : 'Assistant indisponible'}</Text>
                  <Text style={styles.requestOwner}>{r.client_name ?? 'Client'}</Text>
                  <Text style={styles.requestStatus}>{r.status === 'waiting' ? 'À prendre en charge' : r.status === 'active' ? 'En cours' : 'Clôturée'}</Text>
                </View>
                <View style={styles.requestDate}>
                  <Text style={styles.requestTime}>{when.time}</Text>
                  <Text style={styles.requestOwner}>{when.date}</Text>
                </View>
              </Pressable>
              </Animated.View>
            );
          })}
          {requests.length === 0 && <View style={styles.emptyRequests}><Text style={styles.emptyRequestsText}>Aucune demande pour le moment.</Text></View>}
        </ScrollView>
      ) : (
        <KeyboardAvoidingView style={styles.conversation} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
          {!!error && <Text style={styles.error}>{error}</Text>}
          {!!notice && <Text style={styles.success}>{notice}</Text>}
          <BlurTargetView ref={messagesBlurTarget} style={styles.messageList}>
          <ScrollView ref={conversationScroll} style={styles.messageList} contentContainerStyle={[styles.messageContent, { paddingTop: headerHeight + 16 }]} keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => conversationScroll.current?.scrollToEnd({ animated: false })}>
            {conversationMessages.map((m) => (
              <View key={m.key} style={styles.messageGroup}>
                {(!!m.audioId || !!m.text.trim() || !m.propertyIds?.length) && <View style={[styles.bubble, m.role === 'user' ? styles.mine : styles.theirs]}>
                  {m.audioId ? <View style={Platform.OS === 'web' ? styles.webAudioAlignment : undefined}><SupportAudio audioId={m.audioId} /></View> : !!m.text && <Text style={styles.messageText}>{m.text}</Text>}
                  {!m.audioId && !m.text && !m.propertyIds?.length && <Text style={styles.messageText}>Message audio</Text>}
                  {m.showTime && <Text style={styles.messageTime}>{dateParts(m.at).time}</Text>}
                </View>}
                {renderProperties(m.propertyIds)}
              </View>
            ))}
            {conversationMessages.length === 0 && <Text style={styles.muted}>Aucun message.</Text>}
          </ScrollView>
          </BlurTargetView>
          {canHandle ? (
            <View style={styles.composer}>
              <TextInput style={styles.messageInput} value={text} onChangeText={setText} multiline placeholder="Écrire une réponse…" placeholderTextColor={Colors.textFaint} />
              <View style={styles.composerActions}>
                <View style={styles.tools}>
                  <Pressable style={styles.toolButton} onPress={() => { setError(''); setModal('properties'); }} accessibilityRole="button" accessibilityLabel="Joindre des annonces">
                    <Ionicons name="add" size={20} color="#fff" />
                  </Pressable>
                  <Pressable style={styles.toolButton} onPress={() => { setError(''); setModal('profile'); }} accessibilityRole="button" accessibilityLabel="Modifier le profil du client">
                    <Ionicons name="person-outline" size={18} color="#fff" />
                  </Pressable>
                  {selection.length > 0 && <Text style={styles.muted}>{selection.length}/3 biens</Text>}
                </View>
                <Pressable style={[styles.sendButton, (sending || (!text.trim() && !selection.length)) && styles.disabled]} disabled={sending || (!text.trim() && !selection.length)} onPress={() => { void send(); }} accessibilityRole="button" accessibilityLabel="Envoyer">
                  <Ionicons name="send" size={18} color="#fff" />
                </Pressable>
              </View>
            </View>
          ) : <Text style={styles.readOnly}>Cette demande est suivie par un autre conseiller ou clôturée.</Text>}
        </KeyboardAvoidingView>
      )}
      {current && <View style={[styles.overlayHeader, { paddingTop: insets.top }]}>
      <BlurView pointerEvents="none" tint="dark" intensity={HEADER_BLUR_INTENSITY} blurMethod="dimezisBlurViewSdk31Plus" blurTarget={messagesBlurTarget} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.headerBackdrop} />
      <View onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height + insets.top)}>
      <Header right={
        <Pressable onPress={() => { setCurrent(null); setSelection([]); setError(''); setNotice(''); }} style={styles.backButton} accessibilityRole="button" accessibilityLabel="Retour aux demandes">
          <Ionicons name="chevron-back" size={28} color="#fff" />
        </Pressable>
      } />
      <View style={styles.conversationTop}>
      {canHandle && (
        <Animated.View style={[styles.closeButton, { opacity: closeAnimation.interpolate({ inputRange: [0, 1], outputRange: [1, 0.8] }) }]}>
          <Pressable accessibilityRole="button" onHoverIn={() => { closeHovered.current = true; animateClose(true); }} onHoverOut={() => { closeHovered.current = false; animateClose(false); }}
            onPressIn={() => animateClose(true)} onPressOut={() => animateClose(closeHovered.current)}
            disabled={closing} style={styles.closeButtonInner} onPress={() => { void closeRequest(); }}>
            <Text style={styles.closeText}>✓ Clôturer la demande</Text>
          </Pressable>
        </Animated.View>
      )}
      </View>
      </View>
      </View>}
      </BlurTargetView>

      {modal !== null && (
        <KeyboardAvoidingView accessibilityViewIsModal style={[StyleSheet.absoluteFill, styles.modalBackdrop, Platform.OS === 'web' && styles.webModalBackdrop]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <BlurView pointerEvents="none" tint="dark" intensity={15} blurMethod="dimezisBlurViewSdk31Plus"
            blurTarget={blurTarget} style={StyleSheet.absoluteFill} />
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setModal(null)} accessibilityLabel="Fermer" />
          <View style={[styles.modalCard, Platform.OS === 'web' && styles.webModalCard]}>
            <BlurView pointerEvents="none" tint="dark" intensity={65} blurMethod="dimezisBlurViewSdk31Plus"
              blurTarget={blurTarget} style={[StyleSheet.absoluteFill, styles.modalBlur]} />
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>{modal === 'properties' ? 'Joindre des annonces' : 'Modifier le profil'}</Text>
              </View>
              <Pressable style={styles.toolButton} onPress={() => setModal(null)} accessibilityLabel="Fermer la fenêtre">
                <Ionicons name="close" size={20} color="#fff" />
              </Pressable>
            </View>
            {!!error && <Text style={styles.error}>{error}</Text>}
            {modal === 'properties' ? (
              <>
                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalBody}>
                  {profileField('Ville', city, setCity)}
                  {/* Ancien champ libre : profileField('Type de bien', kind, setKind) */}
                  {dropdownField('kind', 'Type de bien', kind, [
                    { value: '', label: 'Tous' },
                    { value: 'appartement', label: 'Appartement' }, { value: 'studio', label: 'Studio' },
                    { value: 'villa', label: 'Villa' }, { value: 'riad', label: 'Riad' },
                    { value: 'bureau', label: 'Bureau' }, { value: 'terrain', label: 'Terrain' },
                  ], setKind)}
                  {profileField('Prix maximum', max, setMax, true)}
                  {/* Ancien champ libre : profileField('Achat ou location', transaction, setTransaction) */}
                  {dropdownField('transaction', 'Achat ou location', transaction, [
                    { value: '', label: 'Tous' }, { value: 'achat', label: 'Achat' }, { value: 'location', label: 'Location' },
                  ], setTransaction)}
                  {profileField('Chambres minimum', bedrooms, setBedrooms, true)}
                  {/* Ancienne liste : un seul équipement pouvait être sélectionné. */}
                  {multiDropdownField('feature', 'Équipements', feature, Array.from(new Map(
                    [...featureOptions, ...feature.split(',').map((item) => item.trim()).filter(Boolean)]
                      .map((item) => [item.toLocaleLowerCase(), { value: item, label: item }] as const),
                  ).values()).sort((a, b) => a.label.localeCompare(b.label, 'fr')), setFeature)}
                  {customFeature && <View style={styles.fieldGroup}>
                    {profileField('Autre équipement', customFeatureInput, setCustomFeatureInput)}
                    <Pressable accessibilityRole="button" style={styles.addFeatureButton} onPress={() => {
                      const additional = customFeatureInput.trim();
                      if (!additional) return;
                      if (additional.includes(',')) { setError('Ajoutez un équipement à la fois.'); return; }
                      setFeature((currentFeatures) => {
                        const existing = currentFeatures.split(',').map((item) => item.trim()).filter(Boolean);
                        return existing.some((item) => item.toLocaleLowerCase() === additional.toLocaleLowerCase())
                          ? currentFeatures : [...existing, additional].join(', ');
                      });
                      setCustomFeatureInput(''); setCustomFeature(false); setError('');
                    }}><Text style={styles.addFeatureText}>Ajouter</Text></Pressable>
                  </View>}
                  <Text style={styles.fieldLabel}>{filtered.length} annonce{filtered.length > 1 ? 's' : ''} · {selection.length}/3 sélectionnée{selection.length > 1 ? 's' : ''}</Text>
                  {filtered.map((p) => (
                    <PropertyRow key={p.id} property={p}
                      onPress={() => setSelection((s) => s.includes(p.id) ? s.filter((id) => id !== p.id) : s.length < 3 ? [...s, p.id] : s)}
                      right={<Ionicons name={selection.includes(p.id) ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={selection.includes(p.id) ? Colors.like : Colors.textMuted} />} />
                  ))}
                  {filtered.length === 0 && <Text style={styles.muted}>Aucune annonce pour ces filtres.</Text>}
                </ScrollView>
                <Pressable style={[styles.primaryButton, (!selection.length || sending) && styles.disabled]} disabled={!selection.length || sending} onPress={() => { void send(); }}>
                  <Text style={styles.primaryButtonText}>Envoyer {selection.length ? `(${selection.length})` : ''}</Text>
                </Pressable>
              </>
            ) : (
              <>
                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalBody}>
                  {profileField('Villes, séparées par des virgules', profileCity, setProfileCity)}
                  {profileField('Quartiers, séparés par des virgules', profileDistrict, setProfileDistrict)}
                  {/* Ancien champ libre : profileField('Types : appartement, studio, villa…', profileType, setProfileType) */}
                  {multiDropdownField('profileKind', 'Types de bien', profileType, [
                    { value: 'appartement', label: 'Appartement' }, { value: 'studio', label: 'Studio' },
                    { value: 'villa', label: 'Villa' }, { value: 'riad', label: 'Riad' },
                    { value: 'bureau', label: 'Bureau' }, { value: 'terrain', label: 'Terrain' },
                  ], setProfileType)}
                  {/* Ancien champ libre : profileField('Achat ou location', profileTransaction, setProfileTransaction) */}
                  {dropdownField('profileTransaction', 'Achat ou location', profileTransaction, [
                    { value: '', label: 'Non précisé' }, { value: 'achat', label: 'Achat' }, { value: 'location', label: 'Location' },
                  ], setProfileTransaction)}
                  {profileField('Budget minimum', profileMinBudget, setProfileMinBudget, true)}
                  {profileField('Budget maximum', profileBudget, setProfileBudget, true)}
                  {profileField('Chambres minimum', profileBedrooms, setProfileBedrooms, true)}
                  {/* Ancien champ libre : profileField('Équipements, séparés par des virgules', profileFeatures, setProfileFeatures) */}
                  {multiDropdownField('profileFeature', 'Équipements', profileFeatures, Array.from(new Map(
                    [...featureOptions, ...profileFeatures.split(',').map((item) => item.trim()).filter(Boolean)]
                      .map((item) => [item.toLocaleLowerCase(), { value: item, label: item }] as const),
                  ).values()).sort((a, b) => a.label.localeCompare(b.label, 'fr')), setProfileFeatures)}
                  {showProfileCustomFeature && <View style={styles.fieldGroup}>
                    {profileField('Autre équipement', profileCustomFeature, setProfileCustomFeature)}
                    <Pressable accessibilityRole="button" style={styles.addFeatureButton} onPress={() => {
                      const additional = profileCustomFeature.trim();
                      if (!additional) return;
                      if (additional.includes(',')) { setError('Ajoutez un équipement à la fois.'); return; }
                      setProfileFeatures((currentFeatures) => {
                        const existing = currentFeatures.split(',').map((item) => item.trim()).filter(Boolean);
                        return existing.some((item) => item.toLocaleLowerCase() === additional.toLocaleLowerCase())
                          ? currentFeatures : [...existing, additional].join(', ');
                      });
                      setProfileCustomFeature(''); setShowProfileCustomFeature(false); setError('');
                    }}><Text style={styles.addFeatureText}>Ajouter</Text></Pressable>
                  </View>}
                </ScrollView>
                <Pressable style={styles.primaryButton} onPress={() => { void saveProfile(); }}><Text style={styles.primaryButtonText}>Enregistrer</Text></Pressable>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  requestList: { flexGrow: 1, padding: 16, gap: 12 },
  emptyRequests: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 64 },
  emptyRequestsText: { color: Colors.textMuted, fontSize: 16, textAlign: 'center' },
  requestCard: { flexDirection: 'row', alignItems: 'center', overflow: 'hidden', borderWidth: 1, borderLeftWidth: 5, borderColor: 'rgba(255,255,255,0.25)', borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.14)', paddingHorizontal: 18, paddingVertical: 9, minHeight: 78 },
  requestMain: { flex: 1, gap: 4 },
  requestTitle: { color: '#fff', fontWeight: '700', fontSize: 16 },
  requestOwner: { color: 'rgba(255,255,255,0.72)', fontSize: 13 },
  requestStatus: { color: Colors.pink, fontSize: 13 },
  requestDate: { alignItems: 'flex-end', gap: 5, marginLeft: 8 },
  requestTime: { color: '#fff', fontWeight: '700', fontSize: 15 },
  conversation: { flex: 1 },
  webScreen: { maxWidth: '100%', paddingHorizontal: 0 },
  overlayHeader: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2 },
  conversationTop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, marginTop: -4 },
  headerBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(28,15,47,0.65)' },
  backButton: { padding: 8 },
  closeButton: { marginLeft: 4, backgroundColor: Colors.orange, borderWidth: 1, borderColor: Colors.orange, borderRadius: 22, overflow: 'hidden' },
  closeButtonInner: { paddingHorizontal: 13, paddingVertical: 5, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  messageList: { flex: 1 },
  messageContent: { padding: 16, paddingTop: 68, gap: 12 },
  messageGroup: { gap: 8 },
  bubble: { maxWidth: '86%', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 18 },
  mine: { alignSelf: 'flex-end', backgroundColor: Colors.primary, borderBottomRightRadius: 4 },
  theirs: { alignSelf: 'flex-start', backgroundColor: Colors.cardStrong, borderBottomLeftRadius: 4 },
  messageText: { color: '#fff', fontSize: 15, lineHeight: 21 },
  messageTime: { color: Colors.textMuted, fontSize: 10, textAlign: 'right', marginTop: 4 },
  webAudioAlignment: { paddingTop: 4 },
  composer: { margin: 12, padding: 10, borderRadius: 20, backgroundColor: Colors.cardStrong, borderWidth: 1, borderColor: Colors.border },
  messageInput: { color: '#fff', fontSize: 15, minHeight: 38, maxHeight: 110, paddingTop: 5, textAlignVertical: 'top' },
  composerActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toolButton: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.10)', alignItems: 'center', justifyContent: 'center' },
  sendButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  readOnly: { color: Colors.textMuted, padding: 16, textAlign: 'center' },
  blurTarget: { flex: 1 },
  muted: { color: Colors.textMuted, fontSize: 13, flexShrink: 1 },
  error: { color: '#ff9292', paddingHorizontal: 16, paddingVertical: 6 },
  success: { color: Colors.like, paddingHorizontal: 16, paddingVertical: 6 },
  modalBackdrop: { justifyContent: 'center', padding: 16, paddingTop: 96, backgroundColor: 'rgba(6,2,17,0.32)', zIndex: 10 },
  webModalBackdrop: { paddingTop: 64 },
  modalCard: { maxHeight: '84%', width: '96%', maxWidth: 620, alignSelf: 'center', borderRadius: 32, padding: 18, backgroundColor: 'rgba(24,10,44,0.35)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 24, elevation: 14 },
  webModalCard: { maxHeight: '96%' },
  modalBlur: { borderRadius: 31, overflow: 'hidden', backgroundColor: 'rgba(25,10,44,0.32)' },
  modalHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(210,210,220,0.7)', alignSelf: 'center', marginBottom: 12 },
  modalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 12 },
  modalTitle: { color: '#fff', fontSize: 20, fontWeight: '700', marginBottom: 4 },
  modalBody: { gap: 8, paddingBottom: 12 },
  fieldGroup: { gap: 5 },
  fieldLabel: { color: 'rgba(255,255,255,0.88)', fontSize: 12, fontWeight: '600', marginTop: 6, marginLeft: 2 },
  floatingLabel: { color: '#FFF', fontSize: 12, fontWeight: '700', marginLeft: 2 },
  fieldFrame: { overflow: 'hidden', borderColor: 'rgba(196,179,218,0.24)', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderRadius: 14 },
  field: { color: 'rgba(255,255,255,0.78)', paddingHorizontal: 14, paddingVertical: 6, height: 40 },
  selectField: { height: 40, paddingHorizontal: 14, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  selectText: { color: 'rgba(255,255,255,0.9)', fontSize: 14, flexShrink: 1 },
  selectOptions: { borderWidth: 1, borderColor: 'rgba(196,179,218,0.24)', borderRadius: 14, backgroundColor: 'rgba(26,12,45,0.92)', overflow: 'hidden' },
  selectOption: { minHeight: 42, paddingHorizontal: 14, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  addFeatureButton: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: Colors.primary },
  addFeatureText: { color: '#fff', fontWeight: '600' },
  primaryButton: { backgroundColor: Colors.primary, padding: 14, borderRadius: 14, alignItems: 'center', marginTop: 12 },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
});
