import { useCallback, useEffect } from 'react';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';

// Bundled with the app: a short two-note chime generated for YETARI (no network needed).
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles assets through require()
const CHIME = require('../assets/sounds/new-order.wav') as number;

/** New-order alert (§5.2): plays even when the phone is on silent. */
export function useChime(): () => void {
  const player = useAudioPlayer(CHIME);
  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false }).catch(() => undefined);
  }, []);
  return useCallback(() => {
    try {
      void player.seekTo(0);
      player.play();
    } catch {
      // A missing audio device must never break the orders screen.
    }
  }, [player]);
}
