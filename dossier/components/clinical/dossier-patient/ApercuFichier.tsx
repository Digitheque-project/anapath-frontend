"use client";

import React, { useEffect, useState } from "react";

/**
 * Fichier joint affiché dans l'historique / le dossier patient : une image s'affiche directement
 * (miniature cliquable), un autre fichier (PDF...) s'ouvre par un bouton. Le service Upload exige
 * le jeton de connexion (GET /files/... → 401 sans en-tête), d'où le téléchargement en blob : un
 * simple <img src> ou lien ne fonctionne pas. Le jeton n'est envoyé qu'à la passerelle du CHU.
 */

const EXT_IMAGE = /\.(jpe?g|png|gif|webp|bmp|svg)(\?.*)?$/i;
const URL_FICHIER = /^(https?:\/\/\S+)?\/files\/[^\s/]+$/i;

export function estFichierJoint(valeur: unknown): valeur is string {
  return typeof valeur === "string" && URL_FICHIER.test(valeur.trim());
}

function lireJeton(): string | null {
  if (typeof window === "undefined") return null;
  for (const cle of ["centralAccessToken", "access_token", "auth_token", "token"]) {
    const v = localStorage.getItem(cle);
    if (v) return v;
  }
  return null;
}

function urlComplete(url: string): string {
  const passerelle = (process.env.NEXT_PUBLIC_GATEWAY_URL || "").replace(/\/+$/, "");
  return /^https?:\/\//i.test(url) ? url : `${passerelle}${url}`;
}

function memeOrigineQuePasserelle(url: string): boolean {
  try {
    const passerelle = process.env.NEXT_PUBLIC_GATEWAY_URL;
    if (!passerelle) return false;
    return new URL(url).origin === new URL(passerelle).origin;
  } catch {
    return false;
  }
}

async function chargerBlob(url: string): Promise<string> {
  const complete = urlComplete(url);
  const jeton = memeOrigineQuePasserelle(complete) ? lireJeton() : null;
  const r = await fetch(complete, { headers: jeton ? { Authorization: `Bearer ${jeton}` } : {} });
  if (!r.ok) throw new Error(String(r.status));
  return URL.createObjectURL(await r.blob());
}

export function ApercuFichier({ url }: { url: string }) {
  const estImage = EXT_IMAGE.test(url);
  const nom = decodeURIComponent(url.split("/").pop() || "fichier");
  const [src, setSrc] = useState<string | null>(null);
  const [erreur, setErreur] = useState(false);

  useEffect(() => {
    if (!estImage) return;
    let lien: string | null = null;
    let actif = true;
    chargerBlob(url)
      .then((u) => { lien = u; if (actif) setSrc(u); else URL.revokeObjectURL(u); })
      .catch(() => actif && setErreur(true));
    return () => { actif = false; if (lien) URL.revokeObjectURL(lien); };
  }, [url, estImage]);

  const ouvrir = async () => {
    const fenetre = window.open("", "_blank");
    try {
      const u = src || (await chargerBlob(url));
      if (fenetre) fenetre.location.href = u;
      else window.location.href = u;
    } catch {
      fenetre?.close();
      alert("Impossible d'ouvrir le fichier.");
    }
  };

  if (estImage && src) {
    return (
      <button type="button" onClick={ouvrir} title="Agrandir" className="mt-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={nom} className="max-h-72 max-w-full rounded-lg border border-slate-200 object-contain" />
      </button>
    );
  }
  if (estImage && !erreur) {
    return <span className="text-xs italic text-slate-400">Chargement de l&apos;image…</span>;
  }
  return (
    <button type="button" onClick={ouvrir} className="mt-1 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-sky-700 hover:bg-slate-100">
      📎 Ouvrir {estImage ? "l'image" : "le fichier"}
    </button>
  );
}

/** Valeur texte de l'historique : aperçu si c'est un fichier joint, texte sinon. */
export function ValeurOuFichier({ valeur }: { valeur: unknown }) {
  if (estFichierJoint(valeur)) return <ApercuFichier url={valeur.trim()} />;
  return <>{String(valeur)}</>;
}
