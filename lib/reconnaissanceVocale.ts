/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Reconnaissance vocale commune (28/11/2026), identique dans chaque front.
 *
 * - NEXT_PUBLIC_DICTEE_URL défini (serveur du CHU, sans Internet) : la voix
 *   est enregistrée phrase par phrase et transcrite par le service « dictée »
 *   de la plateforme (Whisper, hors ligne).
 * - Sinon : reconnaissance du navigateur (Chrome / Edge, avec Internet).
 *
 * `constructeurReconnaissance()` renvoie un constructeur qui s'utilise comme
 * `SpeechRecognition` (lang, continuous, interimResults, onresult, onerror,
 * onend, start, stop) : les composants micro n'ont rien d'autre à changer.
 * Renvoie null si le micro n'est pas disponible (page en http, navigateur
 * trop ancien) : le bouton micro ne s'affiche pas.
 */

const DICTEE_URL = (process.env.NEXT_PUBLIC_DICTEE_URL || '').replace(/\/+$/, '');

// Découpage des phrases : silence d'au moins SILENCE_MS après de la voix.
const SILENCE_MS = 900;
const SEUIL_VOIX = 0.02;
const SEGMENT_MAX_MS = 25000;

function jetonDeConnexion(): string | null {
  const vus: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) vus.push(localStorage.getItem(localStorage.key(i) || '') || '');
  } catch { /* stockage indisponible */ }
  try {
    for (let i = 0; i < sessionStorage.length; i++) vus.push(sessionStorage.getItem(sessionStorage.key(i) || '') || '');
  } catch { /* stockage indisponible */ }
  try {
    document.cookie.split(';').forEach((c) => vus.push(decodeURIComponent(c.split('=').slice(1).join('='))));
  } catch { /* cookies indisponibles */ }
  for (const v of vus) {
    const m = String(v).match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/);
    if (m) return m[0];
  }
  return null;
}

class ReconnaissanceServeur {
  lang = 'fr-FR';
  continuous = true;
  interimResults = false;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  onend: (() => void) | null = null;
  onstart: (() => void) | null = null;

  private flux: MediaStream | null = null;
  private contexte: AudioContext | null = null;
  private enregistreur: MediaRecorder | null = null;
  private morceaux: Blob[] = [];
  private finSegment: Promise<void> = Promise.resolve();
  private voixEntendue = false;
  private derniereVoix = 0;
  private debutSegment = 0;
  private minuteur: ReturnType<typeof setInterval> | null = null;
  private enCours = false;
  private file: Promise<void> = Promise.resolve();

  async start() {
    if (this.enCours) return;
    this.enCours = true;
    try {
      this.flux = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      this.enCours = false;
      this.onerror?.({ error: 'not-allowed' });
      this.onend?.();
      return;
    }
    // Arrêté pendant la demande d'autorisation du micro : on le relâche.
    if (!this.enCours) {
      this.flux.getTracks().forEach((t) => t.stop());
      this.flux = null;
      return;
    }
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    this.contexte = new Ctx();
    const source = this.contexte!.createMediaStreamSource(this.flux);
    const analyseur = this.contexte!.createAnalyser();
    analyseur.fftSize = 1024;
    source.connect(analyseur);
    const echantillons = new Float32Array(analyseur.fftSize);
    this.nouveauSegment();
    this.onstart?.();
    this.minuteur = setInterval(() => {
      analyseur.getFloatTimeDomainData(echantillons);
      let somme = 0;
      for (const x of echantillons) somme += x * x;
      const niveau = Math.sqrt(somme / echantillons.length);
      const maintenant = Date.now();
      if (niveau > SEUIL_VOIX) {
        this.voixEntendue = true;
        this.derniereVoix = maintenant;
      }
      const finDePhrase = this.voixEntendue && maintenant - this.derniereVoix > SILENCE_MS;
      if (finDePhrase || maintenant - this.debutSegment > SEGMENT_MAX_MS) this.couper(true);
    }, 100);
  }

  stop() {
    if (!this.enCours) return;
    this.enCours = false;
    if (this.minuteur) clearInterval(this.minuteur);
    this.minuteur = null;
    this.couper(false);
    this.flux?.getTracks().forEach((t) => t.stop());
    this.contexte?.close().catch(() => {});
    this.flux = null;
    this.contexte = null;
    // onend une fois la dernière phrase enregistrée puis transcrite.
    void this.finSegment.then(() => this.file).then(() => this.onend?.());
  }

  abort() {
    this.stop();
  }

  private nouveauSegment() {
    if (!this.flux) return;
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find(
      (t) => (window as any).MediaRecorder?.isTypeSupported?.(t),
    );
    const enr = new MediaRecorder(this.flux, type ? { mimeType: type } : undefined);
    // Chaque enregistrement garde SES morceaux (07/12/2026) : ils arrivent après
    // l'arrêt, quand la phrase suivante a déjà commencé. Rangés dans celle-ci,
    // ils étaient perdus.
    const morceaux: Blob[] = [];
    this.morceaux = morceaux;
    this.voixEntendue = false;
    this.debutSegment = Date.now();
    enr.ondataavailable = (e) => e.data.size && morceaux.push(e.data);
    enr.start();
    this.enregistreur = enr;
  }

  private couper(continuer: boolean) {
    const enr = this.enregistreur;
    if (!enr) return;
    const avecVoix = this.voixEntendue;
    const morceaux = this.morceaux;
    this.enregistreur = null;
    this.finSegment = new Promise((fini) => {
      enr.onstop = () => {
        if (avecVoix && morceaux.length) {
          const audio = new Blob(morceaux, { type: enr.mimeType || 'audio/webm' });
          this.file = this.file.then(() => this.transcrire(audio));
        }
        fini();
      };
      try {
        enr.stop();
      } catch {
        fini(); // déjà arrêté
      }
    });
    if (continuer && this.enCours) this.nouveauSegment();
  }

  private async transcrire(audio: Blob) {
    const corps = new FormData();
    corps.append('audio', audio, audio.type.includes('ogg') ? 'phrase.ogg' : 'phrase.webm');
    const jeton = DICTEE_URL.startsWith('/') ? null : jetonDeConnexion();
    try {
      const r = await fetch(`${DICTEE_URL}/transcrire`, {
        method: 'POST',
        body: corps,
        headers: jeton ? { Authorization: `Bearer ${jeton}` } : {},
        credentials: DICTEE_URL.startsWith('/') ? 'same-origin' : 'omit',
      });
      if (!r.ok) throw new Error(String(r.status));
      const { texte } = await r.json();
      if (texte && String(texte).trim()) {
        const resultat: any = [{ transcript: `${String(texte).trim()} `, confidence: 1 }];
        resultat.isFinal = true;
        this.onresult?.({ resultIndex: 0, results: [resultat] });
      }
    } catch (e) {
      // Une phrase perdue ne coupe pas la dictée : elle est signalée en console.
      console.warn('Dictée : phrase non transcrite', e);
    }
  }
}

export function constructeurReconnaissance(): any | null {
  if (typeof window === 'undefined') return null;
  if (DICTEE_URL) {
    const ok = Boolean(navigator.mediaDevices?.getUserMedia) && typeof (window as any).MediaRecorder !== 'undefined';
    return ok ? ReconnaissanceServeur : null;
  }
  return (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null;
}
