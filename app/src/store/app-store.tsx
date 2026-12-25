import * as Location from 'expo-location';
import { createContext, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState as RNAppState, Platform } from 'react-native';

import {
  MATCH_THRESHOLD,
  applyNeeds,
  askAssistant,
  emptyProfile,
  emptyConversationContext,
  learnFromSwipe,
  matchingProfile,
  normalizeProfile,
  parseNeeds,
  rankProperties,
  scoreProperty,
  type AssistantOutput,
  type Scored,
} from '@/services/ai';
import * as api from '@/services/api';
import { notify } from '@/utils/platform';
import type { Coords } from '@/services/geo';
import { getPushToken, Notifications, notifyNewMatch, setupNotifications } from '@/services/notifications';
import {
  checkNearby,
  getForegroundPermission,
  requestBackgroundLocation,
  requestForegroundLocation,
  syncBackgroundGeofences,
  type BackgroundStatus,
} from '@/services/proximity';
import type { Approval, ChatMessage, ConversationContext, Lead, Profile, Property, PropertyStats, Role, Swipe, SwipeAction, User, VisitStatus } from '@/types';

type RegisterInput = Omit<User, 'id' | 'role' | 'createdAt'> & { needs?: string; profile?: Partial<Profile> };

type AppState = {
  ready: boolean;
  user: User | null;
  users: User[];
  properties: Property[];
  swipes: Swipe[];
  leads: Lead[];
  /** Vus / likes / visites par bien (promoteur : ses biens ; super admin : tous). */
  stats: PropertyStats[];
  profile: Profile;
  /** Profil + critères de la recherche en cours dans l'assistant : c'est lui qui classe le Matching. */
  matchProfile: Profile;
  chat: ChatMessage[];
  conversationContext: ConversationContext;
  thinking: boolean;
  position: Coords | null;
  locationGranted: boolean;
  backgroundStatus: BackgroundStatus;

  likedIds: Set<string>;
  dislikedIds: Set<string>;
  /** Biens pas encore swipés, triés par compatibilité. */
  deck: Scored[];
  score: (p: Property) => Scored;

  login: (email: string, password: string) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
  /** Client : supprime définitivement son compte et ses données. */
  deleteAccount: () => Promise<void>;
  swipe: (propertyId: string, action: SwipeAction) => Promise<void>;
  resetSwipes: () => Promise<void>;
  beginProfileEditing: () => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  /** Enregistre d'abord le message audio, puis le transcrit et l'envoie à l'assistant. */
  sendAudioMessage: (audioUri: string) => Promise<void>;
  updateProfile: (patch: Partial<Profile>) => Promise<void>;
  refreshProfile: () => Promise<void>;
  enableLocation: () => Promise<boolean>;
  /** À appeler seulement après l'écran d'explication du profil. */
  enableBackgroundLocation: () => Promise<void>;
  /** Demande (ou déplace) une visite à cette date ; les erreurs (créneau pris…) remontent au calendrier. */
  requestVisit: (propertyId: string, visitAt: number, note?: string) => Promise<void>;
  cancelVisit: (leadId: string) => Promise<void>;
  /** Personnel Selix : confirmer, déplacer ou annuler une visite (le client est notifié). Lève l'erreur en cas de conflit. */
  updateVisit: (leadId: string, patch: { visitAt?: number; visitStatus?: VisitStatus }) => Promise<void>;
  busySlots: (propertyId: string) => Promise<number[]>;
  saveProperty: (p: Property) => Promise<void>;
  deleteProperty: (id: string) => Promise<void>;
  updateLead: (id: string, patch: Partial<Lead>) => Promise<void>;
  /** Super admin : confie un lead à un commercial (null = le remettre « à assigner »). */
  assignLead: (id: string, commercialId: string | null) => Promise<void>;
  /** Super admin : valide ou refuse un bien déposé par un promoteur. */
  setApproval: (id: string, approval: Exclude<Approval, 'en attente'>, reason?: string) => Promise<void>;
  /** Super admin : comptes du personnel. Les erreurs (email déjà pris…) remontent à l'écran. */
  createStaff: (input: api.StaffInput) => Promise<User>;
  updateStaff: (id: string, patch: Parameters<typeof api.updateStaffUser>[1]) => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  /** Recharge biens, swipes et leads depuis le serveur. */
  refresh: () => Promise<void>;
};

const Ctx = createContext<AppState | null>(null);

function alertError(e: unknown) {
  notify('Connexion impossible', e instanceof Error ? e.message : String(e));
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp doit être utilisé dans <AppProvider>');
  return ctx;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [swipes, setSwipes] = useState<Swipe[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [stats, setStats] = useState<PropertyStats[]>([]);
  const [profile, setProfile] = useState<Profile>(emptyProfile);
  // Copie synchrone du profil : plusieurs swipes rapides ne doivent pas s'écraser.
  const profileRef = useRef<Profile>(profile);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [conversationContext, setConversationContext] = useState<ConversationContext>(emptyConversationContext);
  const audioClarificationAttempts = useRef(0);
  const [thinking, setThinking] = useState(false);
  const [position, setPosition] = useState<Coords | null>(null);
  const [locationGranted, setLocationGranted] = useState(false);
  const [backgroundStatus, setBackgroundStatus] = useState<BackgroundStatus>('off');
  // Token push enregistré sur le serveur : c'est alors lui qui annonce les nouveaux biens.
  const pushTokenRef = useRef<string | null>(null);

  // ---- Chargement initial ----
  useEffect(() => {
    (async () => {
      try {
        const session = await api.getSession();
        if (session) await loadUser(session);
        else setProperties(await api.getProperties());
      } catch {
        // Serveur injoignable et rien en cache : l'écran de connexion affichera l'erreur.
      }
      setReady(true);
    })();
  }, []);

  /** Données partagées : changent quand l'admin publie ou qu'un client swipe. */
  async function loadShared(role: Role | undefined) {
    const wantsStats = role === 'admin' || role === 'promoteur';
    const [props, sw, ld, us, st] = await Promise.all([
      api.getProperties(),
      api.getSwipes(),
      api.getLeads(),
      api.getUsers(),
      wantsStats ? api.getPropertyStats() : Promise.resolve([] as PropertyStats[]),
    ]);
    setProperties(props);
    setSwipes(sw);
    setLeads(ld);
    setUsers(us);
    setStats(st);
  }

  async function loadUser(u: User) {
    setUser(u);
    const [p, c, context] = await Promise.all([
      api.getProfile(u.id), api.getChat(u.id), api.getConversationContext().catch(() => null), loadShared(u.role),
    ]);
    profileRef.current = normalizeProfile(p);
    setProfile(profileRef.current);
    setChat(c);
    setConversationContext(context ?? emptyConversationContext());
    if (u.role === 'user' && Platform.OS !== 'web') {
      setLocationGranted(await getForegroundPermission());
    }
    // Ancienne procédure : l'enregistrement du token était réservé au rôle « user ».
    if (['user', 'admin', 'commercial'].includes(u.role) && Platform.OS !== 'web') {
      if (await setupNotifications()) {
        const token = await getPushToken();
        if (token) {
          // Ancien comportement : le token était marqué comme enregistré même si l'API échouait.
          // await api.registerPushToken(token).catch(() => undefined);
          // pushTokenRef.current = token;
          try {
            await api.registerPushToken(token);
            pushTokenRef.current = token;
          } catch (error) {
            console.warn('[Selix notifications] Impossible d’enregistrer le token push :', error);
          }
        }
      }
    }
  }

  // Retour au premier plan, ou push reçu app ouverte : on récupère les nouveaux biens.
  const refreshShared = useEffectEvent(() => {
    if (user) loadShared(user.role).catch(() => undefined);
  });
  useEffect(() => {
    const sub = RNAppState.addEventListener('change', (state) => {
      if (state === 'active') refreshShared();
    });
    const pushSub = Notifications?.addNotificationReceivedListener((n) => {
      if (['match', 'visit'].includes(String(n.request.content.data?.kind))) refreshShared();
    });
    return () => {
      sub.remove();
      pushSub?.remove();
    };
  }, []);

  const isClient = user?.role === 'user';
  const mySwipes = useMemo(() => swipes.filter((s) => s.userId === user?.id), [swipes, user]);
  const likedIds = useMemo(
    () => new Set(mySwipes.filter((s) => s.action !== 'dislike').map((s) => s.propertyId)),
    [mySwipes],
  );
  const dislikedIds = useMemo(
    () => new Set(mySwipes.filter((s) => s.action === 'dislike').map((s) => s.propertyId)),
    [mySwipes],
  );
  const matchProfile = useMemo(() => matchingProfile(profile, conversationContext), [profile, conversationContext]);
  const deck = useMemo(() => {
    const swiped = new Set(mySwipes.map((s) => s.propertyId));
    return rankProperties(matchProfile, properties, { exclude: swiped, position }).filter(
      (s) => s.property.status === 'disponible',
    );
  }, [matchProfile, properties, mySwipes, position]);

  /** Biens surveillés pour les alertes de proximité : aimés ou très compatibles. */
  const nearbyCandidates = useMemo(
    () =>
      properties
        .filter((p) => p.status === 'disponible' && !dislikedIds.has(p.id))
        .map((p) => ({ p, score: likedIds.has(p.id) ? 100 : scoreProperty(profile, p).score }))
        .filter((x) => x.score >= MATCH_THRESHOLD)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.p),
    [properties, profile, likedIds, dislikedIds],
  );

  // ---- Suivi de position au premier plan + alertes de proximité ----
  const candidatesRef = useRef(nearbyCandidates);
  const radiusRef = useRef(profile.radiusKm);
  useEffect(() => {
    candidatesRef.current = nearbyCandidates;
    radiusRef.current = profile.radiusKm;
  }, [nearbyCandidates, profile.radiusKm]);

  useEffect(() => {
    if (!isClient || !locationGranted || Platform.OS === 'web') return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Balanced, distanceInterval: 100, timeInterval: 30_000 },
      (loc) => {
        const coords = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
        setPosition(coords);
        if (profile.notifyNearby) checkNearby(coords, candidatesRef.current, radiusRef.current);
      },
    ).then((s) => {
      if (cancelled) s.remove();
      else sub = s;
    });
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [isClient, locationGranted, profile.notifyNearby]);

  // ---- Géofencing en arrière-plan (build natif uniquement) ----
  useEffect(() => {
    if (!isClient || !locationGranted) return;
    syncBackgroundGeofences(nearbyCandidates, profile.radiusKm, profile.notifyNearby)
      .then(setBackgroundStatus)
      .catch(() => setBackgroundStatus('off'));
  }, [isClient, locationGranted, nearbyCandidates, profile.radiusKm, profile.notifyNearby]);

  // ---- « Un nouveau bien correspond à vos besoins » ----
  const notifyFreshMatches = useEffectEvent(async (u: User, props: Property[]) => {
    const seen = await api.getSeenPropertyIds(u.id);
    // Ancien comportement : une liste absente était traitée comme vide et toutes les annonces semblaient nouvelles.
    // const seenIds = seen ?? [];
    if (seen === null) {
      await api.saveSeenPropertyIds(u.id, props.map((p) => p.id));
      return;
    }
    const seenIds = seen;
    const fresh = props.filter((p) => !seenIds.includes(p.id) && p.status === 'disponible');
    // Avec un token push, le serveur a déjà prévenu ce client : pas de doublon local.
    const matches = (pushTokenRef.current ? [] : fresh)
      .map((p) => scoreProperty(profileRef.current, p))
      .filter((s) => s.score >= MATCH_THRESHOLD)
      .slice(0, 3);
    for (const m of matches) await notifyNewMatch(m.property, m.score);
    await api.saveSeenPropertyIds(u.id, Array.from(new Set([...(seen ?? []), ...props.map((p) => p.id)])));
  });
  useEffect(() => {
    if (isClient && user && properties.length) {
      void notifyFreshMatches(user, properties).catch((error) => {
        console.warn('[Selix notifications] Impossible de synchroniser les annonces vues :', error);
      });
    }
  }, [isClient, user, properties]);

  async function persistProfile(next: Profile) {
    const normalized = normalizeProfile(next);
    profileRef.current = normalized;
    setProfile(normalized);
    // Hors connexion, le profil reste à jour dans l'app et sera renvoyé au prochain changement.
    if (user) await api.saveProfile(user.id, normalized).catch(() => undefined);
  }

  /** Reprend le contexte et le profil renvoyés par l'assistant, sans perdre un swipe fait pendant sa réponse. */
  async function applyAssistantOutput(out: AssistantOutput, profileBefore: Profile) {
    if (out.conversationContext) setConversationContext(out.conversationContext);
    if (!out.allowProfileUpdate) return;
    const swipedMeanwhile = profileRef.current !== profileBefore;
    const next = normalizeProfile({ ...out.profile, learned: swipedMeanwhile ? profileRef.current.learned : out.profile.learned });
    // Le swipe a renvoyé au serveur les anciens critères : il faut y remettre les nouveaux.
    if (swipedMeanwhile) return persistProfile(next);
    profileRef.current = next;
    setProfile(next);
  }

  function resetSession() {
    pushTokenRef.current = null;
    setUser(null);
    profileRef.current = emptyProfile();
    setProfile(profileRef.current);
    setChat([]);
    setConversationContext(emptyConversationContext());
    setPosition(null);
    setStats([]);
    setUsers([]);
    setLeads([]);
  }

  const value: AppState = {
    ready,
    user,
    users,
    properties,
    swipes,
    leads,
    stats,
    profile,
    matchProfile,
    chat,
    conversationContext,
    thinking,
    position,
    locationGranted,
    backgroundStatus,
    likedIds,
    dislikedIds,
    deck,
    score: (p) => scoreProperty(matchProfile, p, position),

    async login(email, password) {
      const u = await api.login(email, password);
      await loadUser(u);
      return u;
    },

    async register({ needs, profile: initial, ...input }) {
      const u = await api.register(input);
      let p: Profile = normalizeProfile({ ...emptyProfile(), ...initial });
      if (needs?.trim()) p = applyNeeds(p, parseNeeds(needs));
      await api.saveProfile(u.id, p);
      await loadUser(u);
      return u;
    },

    async logout() {
      await api.logout(pushTokenRef.current);
      resetSession();
    },

    async deleteAccount() {
      await api.deleteAccount();
      // Plus de compte : plus d'alertes de proximité sur cet appareil.
      await syncBackgroundGeofences([], 0, false).catch(() => undefined);
      resetSession();
    },

    async swipe(propertyId, action) {
      if (!user) return;
      const property = properties.find((p) => p.id === propertyId);
      if (!property) return;
      // Optimiste : la carte part tout de suite, le serveur confirme ensuite.
      const isThis = (s: Swipe) => s.userId === user.id && s.propertyId === propertyId;
      setSwipes((prev) => [...prev.filter((s) => !isThis(s)), { userId: user.id, propertyId, action, at: Date.now() }]);
      try {
        setSwipes(await api.recordSwipe(user.id, propertyId, action));
        await persistProfile(learnFromSwipe(profileRef.current, property, action));
        setLeads(await api.getLeads());
      } catch (e) {
        setSwipes((prev) => prev.filter((s) => !isThis(s)));
        alertError(e);
      }
    },

    async resetSwipes() {
      if (!user) return;
      setSwipes(await api.clearSwipes(user.id).catch((e) => (alertError(e), swipes)));
    },

    async beginProfileEditing() {
      if (!user || thinking) throw new Error('Attendez la fin du message en cours.');
      setConversationContext(await api.beginProfileEditing());
    },

    async sendMessage(text) {
      if (!user || thinking || !text.trim()) return;
      audioClarificationAttempts.current = 0;
      const userMsg: ChatMessage = { id: api.uid('m'), role: 'user', text: text.trim(), at: Date.now() };
      const history = [...chat, userMsg];
      setChat(history);
      setThinking(true);
      try {
        const profileBefore = profileRef.current;
        const out = await askAssistant({ text, history: chat, profile: profileBefore, properties, dislikedIds, position, conversationContext });
        await applyAssistantOutput(out, profileBefore);
        const reply: ChatMessage = {
          id: api.uid('m'),
          role: 'assistant',
          text: out.reply,
          propertyIds: out.propertyIds,
          at: Date.now(),
        };
        const next = [...history, reply];
        setChat(next);
        await api.saveChat(user.id, next).catch(() => undefined);
      } finally {
        setThinking(false);
      }
    },

    // Nouvelle procédure audio : le message visible contient l'URI audio; sa transcription sert au LLM.
    async sendAudioMessage(audioUri) {
      if (!user || thinking) return;
      const userMsg: ChatMessage = { id: api.uid('m'), role: 'user', text: '', audioUri, at: Date.now() };
      const visibleHistory = [...chat, userMsg];
      // La bulle apparaît avant d'attendre la transcription et la réponse du modèle.
      setChat(visibleHistory);
      let persistableHistory = visibleHistory;
      setThinking(true);
      try {
        // Un seul envoi du fichier : le serveur le transcrit et le conserve.
        const transcription = await api.transcribeAudio(audioUri);
        userMsg.audioId = transcription.audioId ?? await api.uploadConversationAudio(audioUri);
        const transcript = transcription.text.trim();
        if (!transcript) throw new Error('Aucune parole détectée dans cet enregistrement.');
        const historyWithTranscript = [...chat, { ...userMsg, text: transcript }];
        persistableHistory = historyWithTranscript;
        setChat(historyWithTranscript);
        // Sauvegarde en parallèle de la réponse IA ; attendue avant la sauvegarde finale pour garder l'ordre.
        const transcriptSaved = api.saveChat(user.id, historyWithTranscript).catch(() => undefined);
        const profileBefore = profileRef.current;
        const out = await askAssistant({ text: transcript, history: chat, profile: profileBefore, properties, dislikedIds, position, conversationContext, inputMode: 'audio' });
        audioClarificationAttempts.current = out.needsClarification ? audioClarificationAttempts.current + 1 : 0;
        if (audioClarificationAttempts.current >= 2 && !out.supportRequest) {
          await api.createSupportRequest('unclear_audio', transcript);
          out.reply = 'Votre demande a été transmise à un commercial, qui vous répondra dès que possible.';
          out.propertyIds = [];
          audioClarificationAttempts.current = 0;
        }
        await applyAssistantOutput(out, profileBefore);
        const reply: ChatMessage = {
          id: api.uid('m'),
          role: 'assistant',
          text: out.reply,
          propertyIds: out.propertyIds,
          at: Date.now(),
        };
        const next = [...historyWithTranscript, reply];
        setChat(next);
        await transcriptSaved;
        await api.saveChat(user.id, next).catch(() => undefined);
      } catch (error) {
        // Transcription en échec : l'enregistrement reste réécoutable dans la conversation.
        if (!userMsg.audioId) userMsg.audioId = await api.uploadConversationAudio(audioUri).catch(() => undefined);
        await api.saveChat(user.id, persistableHistory).catch(() => undefined);
        throw error;
      } finally {
        setThinking(false);
      }
    },

    async updateProfile(patch) {
      await persistProfile({ ...profileRef.current, ...patch });
    },

    async refreshProfile() {
      if (!user) return;
      const next = normalizeProfile(await api.getProfile(user.id));
      if (JSON.stringify(next) !== JSON.stringify(profileRef.current)) {
        profileRef.current = next;
        setProfile(next);
        // Un commercial a pu modifier les critères : le serveur a alors clos la recherche en cours.
        setConversationContext(await api.getConversationContext().catch(() => null) ?? emptyConversationContext());
      }
    },

    async enableLocation() {
      const granted = await requestForegroundLocation();
      setLocationGranted(granted);
      if (granted) {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        setPosition({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      }
      return granted;
    },

    async enableBackgroundLocation() {
      await requestBackgroundLocation();
      setBackgroundStatus(await syncBackgroundGeofences(nearbyCandidates, profile.radiusKm, profile.notifyNearby));
    },

    async requestVisit(propertyId, visitAt, note) {
      if (!user) return;
      setLeads(await api.createLead(user.id, propertyId, 'visite', note, visitAt));
    },

    async cancelVisit(leadId) {
      setLeads(await api.updateLead(leadId, { visitStatus: 'annulée' }));
    },

    async updateVisit(leadId, patch) {
      setLeads(await api.updateLead(leadId, patch));
    },

    busySlots: (propertyId) => api.getBusySlots(propertyId).catch(() => []),

    async saveProperty(p) {
      setProperties(await api.saveProperty(p));
    },

    async deleteProperty(id) {
      setProperties(await api.deleteProperty(id));
    },

    async updateLead(id, patch) {
      setLeads(await api.updateLead(id, patch).catch((e) => (alertError(e), leads)));
    },

    async assignLead(id, commercialId) {
      // « assignedTo » présent mais vide = désassigner (voir api.updateLead).
      setLeads(await api.updateLead(id, { assignedTo: commercialId ?? undefined }).catch((e) => (alertError(e), leads)));
    },

    async setApproval(id, approval, reason) {
      setProperties(await api.setPropertyApproval(id, approval, reason));
    },

    async createStaff(input) {
      const created = await api.createStaffUser(input);
      setUsers((prev) => [...prev, created]);
      return created;
    },

    async updateStaff(id, patch) {
      const updated = await api.updateStaffUser(id, patch);
      setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
      // Désactiver un commercial ou changer son rôle remet ses leads « à assigner ».
      if (patch.disabled !== undefined || patch.role !== undefined) setLeads(await api.getLeads());
    },

    async changePassword(current, next) {
      await api.changePassword(current, next);
    },

    async refresh() {
      await loadShared(user?.role);
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
