"use client";

import { alerteModale } from "../../../../lib/boite-dialogue";
import React, { useEffect, useState } from "react";

/**
 * Fichier joint affiché dans l'historique / le dossier patient : une image s'affiche directement
 * (miniature cliquable), un autre fichier (PDF...) s'ouvre par un bouton.
 * - Les services de fichiers exigent le jeton de connexion (401 sans en-tête) : le fichier est
 *   donc téléchargé en blob, un simple <img src> ou lien ne fonctionne pas.
 * - Le fichier est toujours relu via la passerelle du CHU (NEXT_PUBLIC_GATEWAY_URL) avec le
 *   chemin du lien : un lien enregistré avec une ancienne adresse (autre passerelle Render,
 *   futur serveur de l'hôpital) reste lisible, et le jeton ne part jamais vers un autre site.
 */

const EXT_IMAGE = /\.(jpe?g|png|gif|webp|bmp|svg)$/i;
const EXT_AUTRE = /\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip|rar|mp4|mp3|wav|dcm)$/i;
// Chemins des fichiers servis par les services du CHU (Upload, EEG, anciens /uploads).
const CHEMIN_FICHIER = /\/(files|upload\/image|uploads)\/[^\s/?#]+$/i;

function cheminDe(valeur: string): string | null {
  const v = valeur.trim();
  try {
    const u = new URL(v, "http://local");
    if (!/^https?:$/.test(u.protocol)) return null;
    if (!/^https?:\/\//i.test(v) && !v.startsWith("/")) return null;
    return CHEMIN_FICHIER.test(u.pathname) ? `${u.pathname}${u.search}` : null;
  } catch {
    return null;
  }
}

export function estFichierJoint(valeur: unknown): valeur is string {
  return typeof valeur === "string" && !/\s/.test(valeur.trim()) && cheminDe(valeur) !== null;
}

function lireJeton(): string | null {
  if (typeof window === "undefined") return null;
  for (const cle of ["centralAccessToken", "access_token", "auth_token", "token"]) {
    const v = localStorage.getItem(cle);
    if (v) return v;
  }
  return null;
}

async function chargerBlob(url: string): Promise<Blob> {
  const passerelle = (process.env.NEXT_PUBLIC_GATEWAY_URL || "").trim().replace(/\/+$/, "");
  const chemin = cheminDe(url);
  // Sans passerelle configurée : lien tel quel, sans jeton.
  const cible = passerelle && chemin ? `${passerelle}${chemin}` : url;
  const jeton = passerelle && chemin ? lireJeton() : null;
  const r = await fetch(cible, { headers: jeton ? { Authorization: `Bearer ${jeton}` } : {} });
  if (!r.ok) throw new Error(r.status === 404 ? "introuvable" : String(r.status));
  return r.blob();
}

export function ApercuFichier({ url }: { url: string }) {
  const chemin = cheminDe(url) ?? url;
  const nomBrut = chemin.split("?")[0].split("/").pop() || "fichier";
  let nom = nomBrut;
  try {
    nom = decodeURIComponent(nomBrut);
  } catch {
    /* nom non encodé */
  }
  const autreFichier = EXT_AUTRE.test(nom);
  const [src, setSrc] = useState<string | null>(null);
  const [etat, setEtat] = useState<"chargement" | "image" | "fichier" | "introuvable" | "erreur">(
    autreFichier ? "fichier" : "chargement",
  );

  useEffect(() => {
    if (autreFichier) return;
    let lien: string | null = null;
    let actif = true;
    chargerBlob(url)
      .then((blob) => {
        if (!actif) return;
        if (blob.type.startsWith("image/") || (!blob.type && EXT_IMAGE.test(nom))) {
          lien = URL.createObjectURL(blob);
          setSrc(lien);
          setEtat("image");
        } else {
          setEtat("fichier");
        }
      })
      .catch((err: unknown) => {
        if (actif) setEtat(err instanceof Error && err.message === "introuvable" ? "introuvable" : "erreur");
      });
    return () => {
      actif = false;
      if (lien) URL.revokeObjectURL(lien);
    };
  }, [url, nom, autreFichier]);

  const ouvrir = async () => {
    const fenetre = window.open("", "_blank");
    try {
      const u = src || URL.createObjectURL(await chargerBlob(url));
      if (fenetre) fenetre.location.href = u;
      else window.location.href = u;
    } catch {
      fenetre?.close();
      alerteModale("Impossible d'ouvrir le fichier.");
    }
  };

  if (etat === "image" && src) {
    return (
      <button type="button" onClick={ouvrir} title="Agrandir" className="mt-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={nom} className="max-h-72 max-w-full rounded-lg border border-slate-200 object-contain" />
      </button>
    );
  }
  if (etat === "chargement") {
    return <span className="text-xs italic text-slate-400">Chargement du fichier…</span>;
  }
  if (etat === "introuvable") {
    return <span className="text-xs italic text-slate-400">Fichier joint introuvable sur le serveur.</span>;
  }
  return (
    <button
      type="button"
      onClick={ouvrir}
      className="mt-1 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-sky-700 hover:bg-slate-100"
    >
      📎 Ouvrir le fichier
    </button>
  );
}

/** Valeur texte de l'historique : aperçu si c'est un fichier joint, texte sinon. */
export function ValeurOuFichier({ valeur }: { valeur: unknown }) {
  if (estFichierJoint(valeur)) return <ApercuFichier url={valeur.trim()} />;
  return <>{String(valeur)}</>;
}
