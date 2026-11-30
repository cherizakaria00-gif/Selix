import { Ionicons } from '@expo/vector-icons';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { loadConversationAudio } from '@/services/api';

const WAVE = [0.24, 0.42, 0.7, 0.48, 0.88, 0.56, 0.34, 0.76, 0.48, 0.96, 0.62, 0.38, 0.82, 0.54, 0.3, 0.72, 0.94, 0.5, 0.36, 0.78, 0.58, 0.9, 0.42, 0.68, 0.32, 0.84, 0.56, 0.38, 0.74, 0.46];

function Wave({ progress = 0 }: { progress?: number }) {
  return <View style={styles.wave} accessibilityLabel="Onde sonore du message vocal">
    {WAVE.map((height, index) => <View key={index} style={[styles.bar, {
      height: 5 + height * 20,
      backgroundColor: index < progress * WAVE.length ? '#fff' : 'rgba(255,255,255,0.42)',
    }]} />)}
  </View>;
}

function Player({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const duration = Math.max(0, Math.floor(status.duration || 0));
  const current = Math.max(0, Math.floor(status.currentTime || 0));
  const progress = duration ? Math.min(1, current / duration) : 0;
  const displayedTime = status.playing ? current : duration;
  const toggle = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      setError('');
      if (player.playing) { player.pause(); return; }
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (status.didJustFinish || (player.duration > 0 && player.currentTime >= player.duration)) await player.seekTo(0);
      player.play();
    } catch { setError('Lecture audio impossible.'); }
    finally { busy.current = false; }
  };
  return <View style={styles.player}>
    <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel={status.playing ? 'Mettre l’audio en pause' : 'Lire le message audio'} onPress={() => { void toggle(); }}>
      <Ionicons name={status.playing ? 'pause' : 'play'} size={17} color="#fff" />
    </Pressable>
    <View style={styles.details}>
      <Wave progress={progress} />
      <Text style={styles.time}>{Math.floor(displayedTime / 60)}:{String(displayedTime % 60).padStart(2, '0')}</Text>
      {!!error && <Text style={styles.time} accessibilityLiveRegion="polite">{error}</Text>}
    </View>
  </View>;
}

export function SupportAudio({ audioId }: { audioId: string }) {
  const [uri, setUri] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setUri('');
    setError('');
    void loadConversationAudio(audioId).then((value) => {
      if (!cancelled) setUri(value);
    }).catch(() => {
      if (!cancelled) setError('Audio indisponible. Touchez pour réessayer.');
    });
    return () => { cancelled = true; };
  }, [audioId, attempt]);

  if (uri) return <Player uri={uri} />;
  return <View style={styles.player}>
    <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel="Réessayer le chargement audio" disabled={!error} onPress={retry}>
      {error ? <Ionicons name="refresh" size={17} color="#fff" /> : <ActivityIndicator size="small" color="#fff" />}
    </Pressable>
    <View style={styles.details}>
      <Wave />
      <Text style={styles.time} accessibilityLiveRegion="polite">{error || '0:00'}</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  player: { minWidth: 190, maxWidth: 260, flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  details: { flex: 1, gap: 4, transform: [{ translateY: Platform.OS === 'web' ? 10 : 6 }] },
  wave: { height: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2 },
  bar: { width: 3, borderRadius: 2 },
  time: { color: '#fff', fontSize: 11 },
});
