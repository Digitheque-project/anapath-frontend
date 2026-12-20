/**
 * Sonnerie commune à tous les services du CHU (20/12/2026) : le fichier
 * public/notification.mp3 de l'Accueil, pour toute notification normale.
 * Les urgences gardent leur propre son, distinct.
 */
let audio: HTMLAudioElement | null = null;

export function jouerSonNotificationCommun(volume = 0.7): void {
  if (typeof window === "undefined") return;
  try {
    if (!audio) audio = new Audio("/notification.mp3");
    audio.volume = volume;
    audio.currentTime = 0;
    void audio.play().catch(() => {});
  } catch {
    // Son bloqué par le navigateur (aucune interaction encore) : la notification reste affichée.
  }
}
