'use client';

/**
 * Photo de profil de l'agent connecté (22/12/2026). Fichier identique dans tous
 * les modules, placé à côté de FlotteServices.tsx.
 *
 * La photo est déposée depuis la bulle de messagerie ou les Paramètres de
 * l'administration (PUT /users/moi/photo) et lue ici par GET /users/moi/photo,
 * avec le jeton de l'agent. Pas de photo (404) ou pas de jeton : null, et la
 * barre du haut affiche les initiales. Jamais d'image fictive.
 */
import { useEffect, useState, type ReactNode } from 'react';

/** Évènement envoyé quand l'agent change ou retire sa photo : les avatars se rechargent. */
export const EVT_PHOTO = 'chu-photo-moi';

function lireJeton(): string | null {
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
  const maintenant = Date.now() / 1000;
  for (const v of vus) {
    const m = String(v).match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/);
    if (!m) continue;
    try {
      const b = m[0].split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const p = JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
      if (p?.userId && (!p.exp || p.exp > maintenant)) return m[0];
    } catch { /* jeton illisible */ }
  }
  return null;
}

async function chargerPhoto(): Promise<Blob | null> {
  const passerelle = (process.env.NEXT_PUBLIC_GATEWAY_URL || '').replace(/\/+$/, '');
  const jeton = lireJeton();
  const t = Date.now();
  let r: Response | null = null;
  if (jeton && passerelle) {
    r = await fetch(`${passerelle}/users/moi/photo?t=${t}`, { headers: { Authorization: `Bearer ${jeton}` } }).catch(() => null);
  } else {
    // Jeton en cookie httpOnly (Anapath, EEG) : relais du module vers la passerelle.
    r = await fetch(`/api/passerelle/users/moi/photo?t=${t}`, { cache: 'no-store' }).catch(() => null);
  }
  if (!r || !r.ok) return null;
  const blob = await r.blob();
  return blob.type.startsWith('image/') ? blob : null;
}

/** Adresse locale (blob:) de la photo de l'agent connecté, ou null s'il n'en a pas. */
export function usePhotoMoi(): string | null {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let objet: string | null = null;
    let annule = false;
    const charger = () => {
      chargerPhoto().then((blob) => {
        if (annule) return;
        if (objet) URL.revokeObjectURL(objet);
        objet = blob ? URL.createObjectURL(blob) : null;
        setSrc(objet);
      });
    };
    charger();
    window.addEventListener(EVT_PHOTO, charger);
    return () => {
      annule = true;
      window.removeEventListener(EVT_PHOTO, charger);
      if (objet) URL.revokeObjectURL(objet);
    };
  }, []);

  return src;
}

/**
 * Contenu du cercle de l'avatar : la photo de l'agent si elle existe, sinon ce
 * qui est passé en enfant (ses initiales).
 */
export function AvatarPhoto({ children }: { children?: ReactNode }) {
  const photo = usePhotoMoi();
  // eslint-disable-next-line @next/next/no-img-element
  return photo ? <img src={photo} alt="" className="h-full w-full rounded-full object-cover" /> : <>{children}</>;
}
