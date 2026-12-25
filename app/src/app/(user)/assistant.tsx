import { Ionicons } from '@expo/vector-icons';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  useAudioPlayer,
  useAudioPlayerStatus,
} from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { PropertyRow } from '@/components/property-card';
import { SupportAudio } from '@/components/support-audio';
import { Header, KeyboardAware, Logo, Screen } from '@/components/ui';
import { Colors, Radius } from '@/constants/theme';
import { describeProfile } from '@/services/ai';
import * as api from '@/services/api';
import { useApp } from '@/store/app-store';
import type { ChatMessage } from '@/types';

const SUGGESTIONS = [
  'Appartement 2 chambres à louer à Casablanca, max 15 000 DH',
  'Villa avec piscine à Marrakech, budget 9 millions',
  'Des biens près de moi',
  'Montre-moi d’autres propositions',
  'Recommencer ma recherche',
];

const AUDIO_WAVE_SHAPE = [
  0.24, 0.42, 0.7, 0.48, 0.88, 0.56, 0.34, 0.76, 0.48, 0.96,
  0.62, 0.38, 0.82, 0.54, 0.3, 0.72, 0.94, 0.5, 0.36, 0.78,
  0.58, 0.9, 0.42, 0.68, 0.32, 0.84, 0.56, 0.38, 0.74, 0.46,
];

/** Isole les groupes de chiffres en LTR pour empêcher le texte arabe RTL d'en inverser l'ordre visuel. */
function preserveLtrNumberOrder(text: string): string {
  return text.replace(/\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?/g, '\u2066$&\u2069');
}

function AudioPlayback({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const playbackPending = useRef(false);
  const [playbackError, setPlaybackError] = useState('');
  const duration = Math.max(0, Math.floor(status.duration || 0));
  const current = Math.max(0, Math.floor(status.currentTime || 0));
  const progress = duration ? Math.min(1, current / duration) : 0;
  const activeBars = Math.floor(progress * AUDIO_WAVE_SHAPE.length);
  const timeLabel = (value: number) => `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;

  async function togglePlayback() {
    if (playbackPending.current) return;
    playbackPending.current = true;
    setPlaybackError('');
    try {
      if (player.playing) {
        player.pause();
        return;
      }
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      // À la fin d'une piste, play() seul ne suffit pas pour la réécouter.
      if (status.didJustFinish || (player.duration > 0 && player.currentTime >= player.duration)) {
        await player.seekTo(0);
      }
      player.play();
    } catch (error) {
      console.warn('[Selix audio] Lecture impossible :', error);
      setPlaybackError(error instanceof Error ? error.message : 'Impossible de lire cet audio.');
    } finally {
      playbackPending.current = false;
    }
  }

  return (
    <View style={styles.audioPlayback}>
      <Pressable
        onPress={() => { void togglePlayback(); }}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Mettre l’audio en pause' : 'Lire le message audio'}
        style={styles.audioPlayButton}>
        <Ionicons name={status.playing ? 'pause' : 'play'} size={17} color="#fff" />
      </Pressable>
      <View style={styles.audioPlaybackDetails}>
        <View style={styles.audioWaveform} accessibilityLabel="Onde sonore du message vocal">
          {AUDIO_WAVE_SHAPE.map((height, index) => (
            <View
              key={index}
              style={[styles.audioWaveBar, {
                height: 5 + height * 20,
                backgroundColor: index < activeBars ? '#fff' : 'rgba(255,255,255,0.42)',
              }]}
            />
          ))}
        </View>
        <Text style={styles.audioDuration}>{timeLabel(status.playing ? current : duration)}</Text>
        {playbackError ? <Text style={styles.audioDuration} accessibilityLiveRegion="polite">{playbackError}</Text> : null}
      </View>
    </View>
  );
}

export default function Assistant() {
  const { user, chat, sendMessage, sendAudioMessage, thinking, properties, matchProfile, score, refreshProfile } = useApp();
  const [text, setText] = useState('');
  // Voix : mono 64 kbit/s suffit à la transcription et divise par deux le fichier à envoyer.
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, isMeteringEnabled: true, directory: 'document' });
  const recorderState = useAudioRecorderState(recorder, 100);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [audioMessage, setAudioMessage] = useState('');
  const [permissionSettingsRequired, setPermissionSettingsRequired] = useState(false);
  const [supportRequest, setSupportRequest] = useState<api.SupportRequest | null>(null);
  const [supportMessages, setSupportMessages] = useState<ChatMessage[]>([]);
  const [answeredSupportRequests, setAnsweredSupportRequests] = useState<{ createdAt: number; firstReplyAt: number }[]>([]);
  const [supportLoaded, setSupportLoaded] = useState(false);
  const list = useRef<FlatList<ChatMessage>>(null);
  const refreshProfileRef = useRef(refreshProfile);
  useEffect(() => { refreshProfileRef.current = refreshProfile; }, [refreshProfile]);
  const hadOpenSupport = useRef(false);
  const followingLatest = useRef(true);
  const scrollGestureActive = useRef(false);
  const criteria = describeProfile(matchProfile);
  const audioLevel = typeof recorderState.metering === 'number'
    ? Math.max(0.12, Math.min(1, (recorderState.metering + 60) / 60))
    : 0.2;
  const waveformShape = [0.35, 0.56, 0.76, 0.48, 1, 0.68, 0.86, 0.55, 0.32, 0.62, 0.42, 0.78, 0.5, 0.9, 0.38, 0.7, 0.54, 0.84, 0.46, 0.58, 0.82, 0.4, 0.7, 0.52, 0.92, 0.44, 0.66];
  const waveformLevels = waveformShape.map((shape) => Math.max(0.12, audioLevel * shape));

  const welcome: ChatMessage = {
    id: 'welcome',
    role: 'assistant',
    text: `Bonjour ${user?.name.split(' ')[0] ?? ''}, je suis l’assistant Selix.\nDites-moi ce que vous cherchez (location ou achat, ville, budget, chambres…) et je vous propose les meilleurs biens. J’apprends aussi de vos swipes.`,
    at: 0,
  };
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const requests = await api.getSupportRequests();
        const open = requests.find((r) => r.status === 'waiting' || r.status === 'active') ?? null;
        if (open || hadOpenSupport.current) await refreshProfileRef.current();
        hadOpenSupport.current = Boolean(open);
        const conversations = await Promise.all(requests.map(async (r) => {
          const items = await api.getSupportMessages(r.id);
          const firstReply = items.find((m) => m.sender_role === 'commercial' || m.sender_role === 'admin');
          // Le premier message est déjà dans l'historique de la conversation IA.
          const messages = items.slice(1).map((m): ChatMessage => ({
            id: m.id, role: m.sender_role === 'user' ? 'user' : 'assistant',
            // Ancien affichage : préfixe « Conseiller Selix : » avant chaque réponse.
            text: m.text, audioId: m.audio_id ?? undefined,
            propertyIds: m.property_ids, at: Number(m.created_at),
          }));
          return { messages, answered: firstReply && r.reason === 'llm_unavailable' ? { createdAt: Number(r.created_at), firstReplyAt: Number(firstReply.created_at) } : null };
        }));
        if (!cancelled) {
          setSupportRequest(open);
          setSupportMessages(conversations.flatMap((conversation) => conversation.messages));
          setAnsweredSupportRequests(conversations.flatMap((conversation) => conversation.answered ? [conversation.answered] : []));
          setSupportLoaded(true);
        }
      } catch {
        if (!cancelled) setSupportLoaded(true);
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user?.id]);

  // Ancien affichage : const conversation = [...chat, ...supportMessages].sort((a, b) => a.at - b.at);
  const unavailableText = 'L’assistant est momentanément indisponible. Votre demande a été transmise à un commercial, qui répondra dès que possible.';
  const pendingNotice: ChatMessage[] = supportRequest && supportRequest.reason === 'llm_unavailable'
    && !answeredSupportRequests.some(({ createdAt }) => createdAt === Number(supportRequest.created_at))
    && !chat.some((message) => message.role === 'assistant' && message.text === unavailableText
      && Math.abs(message.at - Number(supportRequest.created_at)) <= 120000)
    ? [{ id: `support-notice-${supportRequest.id}`, role: 'assistant', text: unavailableText, at: Number(supportRequest.created_at) + 1 }]
    : [];
  const conversation = [...chat, ...supportMessages, ...pendingNotice].filter((message) => {
    if (message.role !== 'assistant' || message.text !== unavailableText) return true;
    return !answeredSupportRequests.some(({ createdAt, firstReplyAt }) => message.at >= createdAt - 5000 && message.at <= createdAt + 120000 && firstReplyAt >= createdAt);
  }).sort((a, b) => a.at - b.at);
  const messages = [welcome, ...conversation];
  const latestMessage = conversation[conversation.length - 1];
  const latestAssistantId = latestMessage?.role === 'assistant' ? latestMessage.id : null;

  useEffect(() => {
    if (!latestAssistantId) return;
    const frame = requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [latestAssistantId]);

  function scrollToLatestIfFollowing() {
    if (followingLatest.current && !scrollGestureActive.current) {
      // Sans animation : aucun défilement automatique ne continue pendant un nouveau geste.
      list.current?.scrollToEnd({ animated: false });
    }
  }

  async function send(value = text) {
    if (thinking || transcribingAudio || !supportLoaded) return;
    if (recordingAudio || recorderState.isRecording) {
      setRecordingAudio(false);
      setTranscribingAudio(true);
      setAudioMessage('');
      try {
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) throw new Error('L’enregistrement audio est introuvable.');
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        setText('');
        Keyboard.dismiss();
        if (supportRequest) {
          // Ancien comportement : seul le texte transcrit était transmis au commercial.
          // const transcript = (await api.transcribeAudio(uri)).trim();
          // const items = await api.sendSupportMessage(supportRequest.id, transcript);
          const audioId = await api.uploadConversationAudio(uri);
          const items = await api.sendSupportMessage(supportRequest.id, '', [], audioId);
          setSupportMessages((previous) => [...previous.filter((m) => !items.some((v) => v.id === m.id)),
            ...items.slice(1).map((m): ChatMessage => ({
              id: m.id, role: m.sender_role === 'user' ? 'user' : 'assistant',
              text: m.text, audioId: m.audio_id ?? undefined,
              propertyIds: m.property_ids, at: Number(m.created_at),
            }))]);
        } else {
          await sendAudioMessage(uri);
        }
      } catch (error) {
        setAudioMessage(error instanceof Error ? error.message : 'Impossible de traiter cet enregistrement.');
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      } finally {
        setRecordingAudio(false);
        setTranscribingAudio(false);
      }
      return;
    }
    if (!value.trim()) return;
    // Ancien comportement : le champ était vidé seulement après la réponse du serveur.
    // setText('');
    setText((current) => current === value ? '' : current);
    Keyboard.dismiss();
    try {
      if (supportRequest) {
        const items = await api.sendSupportMessage(supportRequest.id, value.trim());
        setSupportMessages((previous) => [...previous.filter((m) => !items.some((v) => v.id === m.id)),
          ...items.slice(1).map((m): ChatMessage => ({
            id: m.id, role: m.sender_role === 'user' ? 'user' : 'assistant',
            text: m.text, audioId: m.audio_id ?? undefined,
            propertyIds: m.property_ids, at: Number(m.created_at),
          }))]);
      } else {
        await sendMessage(value.trim());
        await api.getSupportRequests()
          .then((requests) => setSupportRequest(requests.find((r) => r.status === 'waiting' || r.status === 'active') ?? null))
          .catch(() => undefined);
      }
    } catch (error) {
      if (supportRequest) setText((current) => current || value);
      setAudioMessage(`L’envoi n’a pas pu être confirmé. ${error instanceof Error ? error.message : ''}`.trim());
    }
  }

  async function toggleAudioRecording() {
    if (recordingAudio || transcribingAudio || thinking) return;
    setAudioMessage('');
    setPermissionSettingsRequired(false);
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setPermissionSettingsRequired(!permission.canAskAgain);
        setAudioMessage(permission.canAskAgain
          ? 'L’accès au microphone est refusé. Appuyez sur le micro et autorisez-le pour enregistrer.'
          : 'L’accès au microphone est bloqué. Autorisez-le dans les réglages du téléphone.');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecordingAudio(true);
    } catch (error) {
      setRecordingAudio(false);
      setAudioMessage(error instanceof Error ? error.message : 'Impossible de traiter cet enregistrement.');
      if (recorderState.isRecording) await recorder.stop().catch(() => undefined);
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    } finally {
      setTranscribingAudio(false);
    }
  }

  return (
    <Screen>
      <Header
        left={
          <View style={styles.headerLeft}>
            <View style={styles.avatar}>
              <Logo variant="mark" height={22} />
            </View>
            <View>
              <Text style={styles.name}>Assistant Selix</Text>
              <Text style={styles.status}>{supportRequest ? '● Assistance humaine' : '● IA immobilière · en ligne'}</Text>
            </View>
          </View>
        }
      />
      {criteria ? (
        <View style={styles.criteria}>
          <Ionicons name="sparkles" size={13} color={Colors.gold} />
          <Text style={styles.criteriaText} numberOfLines={2}>
            Vos besoins : {criteria}
          </Text>
        </View>
      ) : null}

      <KeyboardAware>
        <Pressable style={{ flex: 1 }} onPress={Keyboard.dismiss} accessible={false}>
          <FlatList
            ref={list}
            style={{ flex: 1 }}
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            keyboardShouldPersistTaps="handled"
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={{ padding: 16, gap: 12 }}
            scrollEventThrottle={16}
            onScroll={({ nativeEvent }) => {
              const { contentSize, contentOffset, layoutMeasurement } = nativeEvent;
              const distanceToBottom =
                contentSize.height - layoutMeasurement.height - contentOffset.y;

              followingLatest.current = distanceToBottom <= 250;
            }}
            onScrollBeginDrag={() => {
              scrollGestureActive.current = true;
            }}
            onScrollEndDrag={() => {
              scrollGestureActive.current = false;
            }}
            onMomentumScrollBegin={() => {
              scrollGestureActive.current = true;
            }}
            onMomentumScrollEnd={() => {
              scrollGestureActive.current = false;
            }}
            onContentSizeChange={scrollToLatestIfFollowing}
            onLayout={scrollToLatestIfFollowing}
            renderItem={({ item }) => (
              <View style={{ gap: 8 }}>
                {(!!item.audioId || !!item.audioUri || !!item.text.trim() || !item.propertyIds?.length) && <View style={[styles.bubble, item.role === 'user' ? styles.mine : styles.theirs]}>
                  {item.audioUri ? <AudioPlayback uri={item.audioUri} /> : item.audioId
                    ? <SupportAudio audioId={item.audioId} />
                    : <Text style={styles.bubbleText}>{preserveLtrNumberOrder(item.text)}</Text>}
                </View>}
                {item.propertyIds?.map((id) => {
                  const p = properties.find((x) => x.id === id);
                  return p ? <PropertyRow key={id} property={p} score={score(p).score} /> : null;
                })}
              </View>
            )}
            ListFooterComponent={
              thinking ? (
                <View style={[styles.bubble, styles.theirs, { marginTop: 12, flexDirection: 'row', gap: 8 }]}>
                  <ActivityIndicator size="small" color={Colors.pink} />
                  <Text style={styles.bubbleText}>Je cherche les meilleurs biens…</Text>
                </View>
              ) : undefined
            }
          />
        </Pressable>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={styles.suggestions}
          keyboardShouldPersistTaps="handled">
          {SUGGESTIONS.map((s) => (
            <Pressable key={s} onPress={() => send(s)} style={styles.suggestion}>
              <Text style={styles.suggestionText}>{s}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.composer}>
          <View style={styles.composerField}>
            {recorderState.isRecording ? (
              <View style={styles.waveform} accessibilityLabel="Niveau sonore du microphone">
                {waveformLevels.map((level, index) => (
                  <View key={index} style={[styles.waveformBar, { height: 5 + level * 22 }]} />
                ))}
              </View>
            ) : (
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={transcribingAudio ? 'Transcription en cours…' : 'Décrivez votre besoin…'}
                placeholderTextColor={Colors.textFaint}
                style={styles.composerTextInput}
                multiline
                editable={!transcribingAudio}
                onSubmitEditing={() => send()}
                submitBehavior="submit"
                returnKeyType="send"
              />
            )}
            {!recordingAudio && !recorderState.isRecording && !transcribingAudio ? (
              <Pressable
                onPress={toggleAudioRecording}
                disabled={thinking}
                accessibilityRole="button"
                accessibilityLabel="Enregistrer une demande vocale"
                style={[styles.audioButton, thinking && { opacity: 0.5 }]}>
                <Ionicons name="mic" size={20} color="#fff" />
              </Pressable>
            ) : null}
          </View>
          <Pressable
            onPress={() => send()}
            disabled={(!text.trim() && !recordingAudio && !recorderState.isRecording) || thinking || transcribingAudio}
            style={[styles.send, ((!text.trim() && !recordingAudio && !recorderState.isRecording) || thinking || transcribingAudio) && { opacity: 0.4 }]}>
            {transcribingAudio ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="arrow-up" size={22} color="#fff" />}
          </Pressable>
        </View>
        {audioMessage ? (
          <View style={styles.audioFeedback}>
            <Text style={styles.audioMessage}>{audioMessage}</Text>
            {permissionSettingsRequired ? (
              <Pressable onPress={() => Linking.openSettings()} accessibilityRole="button">
                <Text style={styles.settingsLink}>Ouvrir les réglages</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </KeyboardAware>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: '#fff', fontWeight: '700', fontSize: 16 },
  status: { color: Colors.like, fontSize: 11, marginTop: 2 },
  criteria: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 16,
    padding: 10,
    borderRadius: Radius.md,
    backgroundColor: 'rgba(245,165,36,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(245,165,36,0.3)',
  },
  criteriaText: { color: Colors.text, fontSize: 12, flex: 1 },
  bubble: { maxWidth: '86%', padding: 12, borderRadius: 18 },
  mine: {
    alignSelf: 'flex-end',
    backgroundColor: Colors.primary,
    borderBottomRightRadius: 4,
  },
  theirs: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.cardStrong,
    borderBottomLeftRadius: 4,
  },
  bubbleText: { color: '#fff', fontSize: 15, lineHeight: 21 },
  audioPlayback: { minWidth: 190, maxWidth: 260, flexDirection: 'row', alignItems: 'center', gap: 10 },
  audioPlayButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioPlaybackDetails: { flex: 1, gap: 4, transform: [{ translateY: Platform.OS === 'web' ? 10 : 6 }] },
  audioWaveform: { height: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2 },
  audioWaveBar: { width: 3, borderRadius: 2 },
  audioDuration: { color: '#fff', fontSize: 11 },
  suggestions: { paddingHorizontal: 16, gap: 8, paddingVertical: 8 },
  suggestion: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: Colors.card,
  },
  suggestionText: { color: Colors.textMuted, fontSize: 12 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    padding: 12,
    paddingTop: 4,
  },
  composerField: {
    flex: 1,
    minHeight: 48,
    maxHeight: 110,
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: Colors.card,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 24,
    paddingLeft: 16,
    paddingRight: 6,
  },
  composerTextInput: {
    flex: 1,
    color: '#fff',
    fontSize: 15,
    minHeight: 46,
    maxHeight: 108,
    paddingTop: 12,
    paddingBottom: 12,
  },
  audioButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  waveform: {
    flex: 1,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
    marginHorizontal: 10,
    marginBottom: 4,
  },
  waveformBar: { width: 2, borderRadius: 1, backgroundColor: '#FF7190' },
  audioFeedback: { paddingHorizontal: 18, paddingBottom: 6, gap: 4 },
  audioMessage: { color: Colors.textMuted, fontSize: 12 },
  settingsLink: { color: Colors.gold, fontSize: 12, fontWeight: '600' },
  input: {
    flex: 1,
    color: '#fff',
    fontSize: 15,
    maxHeight: 110,
    minHeight: 48,
    backgroundColor: Colors.card,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 13,
    paddingBottom: 13,
  },
  send: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.magenta,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
