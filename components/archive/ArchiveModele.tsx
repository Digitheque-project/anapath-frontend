"use client";

/**
 * Archive commune à tous les services du CHU, sur le modèle de l'Endoscopie (21/12/2026) :
 * - une seule ligne par patient, quel que soit le nombre de passages ;
 * - filtres appliqués automatiquement, recherche dans tout le texte de l'archive ;
 * - le détail montre tout le parcours du patient, replié par passage puis par élément.
 * Fichier identique dans chaque application : le service fournit ses éléments
 * (ElementArchive) et le contenu à afficher ; toute la présentation est ici.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/* ───────────────────────────── Types ───────────────────────────── */

export type Ton = "ok" | "attente" | "refus" | "neutre";

export interface PatientArchive {
  /** Clé de regroupement (jamais affichée). */
  id: string;
  nom: string;
  prenom?: string | null;
  /** Identité affichée en tête du détail : [libellé, valeur]. */
  infos?: [string, string | null | undefined][];
  priseEnCharge?: boolean;
}

export interface ElementArchive {
  cle: string;
  patient: PatientArchive;
  /** Date du passage (ISO). */
  date: string | null | undefined;
  /** Éléments d'un même passage : même valeur. Par défaut, le même jour. */
  passage?: string | null;
  /** Affiche l'heure à côté de la date du passage. */
  avecHeure?: boolean;
  /** Date enregistrée en « heure murale » (sans fuseau) : lue sans décalage. */
  heureMurale?: boolean;
  /** Nom complet de l'examen, de l'acte ou du document (sans abréviation). */
  type: string;
  /** Plusieurs examens dans le même élément (ex. analyses d'un résultat) : un badge et un choix de filtre chacun. */
  types?: string[];
  resume?: string | null;
  statut?: { texte: string; ton: Ton } | null;
  /** Valeurs des filtres propres au service (voir la propriété « filtres »). */
  criteres?: Record<string, string | null | undefined>;
  /** Texte supplémentaire pour la recherche (voir texteDe). */
  texte?: string;
  /** Contenu complet, affiché (et chargé) seulement une fois l'élément déplié. */
  contenu: () => ReactNode;
}

/* ─────────────────────────── Utilitaires ─────────────────────────── */

const sansAccents = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/gi, "oe").replace(/æ/gi, "ae").toLowerCase();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;
const DATE_ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}|$)/;

/** Tout le texte d'un objet reçu du serveur, pour la recherche (identifiants et liens exclus). */
export function texteDe(v: unknown, profondeur = 0): string {
  if (v === null || v === undefined || profondeur > 8) return "";
  if (typeof v === "string") return UUID.test(v) || v.startsWith("data:") || v.startsWith("http") ? "" : v;
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map((x) => texteDe(x, profondeur + 1)).join(" ");
  if (typeof v === "object") return Object.values(v).map((x) => texteDe(x, profondeur + 1)).join(" ");
  return "";
}

/** Identité du patient (en-tête du détail) à partir d'une fiche patient, quel que soit le service. */
export function infosPatientArchive(fiche: unknown): [string, string | null | undefined][] {
  const p = (fiche ?? {}) as Record<string, unknown>;
  const txt = (...cles: string[]) => {
    for (const c of cles) {
      const v = p[c];
      if ((typeof v === "string" && v.trim() && !UUID.test(v)) || typeof v === "number") return String(v);
    }
    return null;
  };
  const naissance = txt("dateNaissance", "date_naissance", "dateDeNaissance");
  const n = naissance ? new Date(naissance) : null;
  const sexe = txt("sexe", "genre");
  let age = txt("age");
  if (age && /^\d+$/.test(age)) age = `${age} an${Number(age) > 1 ? "s" : ""}`;
  if (n && !Number.isNaN(n.getTime())) {
    const auj = new Date();
    const mois = (auj.getFullYear() - n.getFullYear()) * 12 + auj.getMonth() - n.getMonth() - (auj.getDate() < n.getDate() ? 1 : 0);
    if (mois >= 0) age = mois < 12 ? `${mois} mois` : `${Math.floor(mois / 12)} an${mois >= 24 ? "s" : ""}`;
  }
  return [
    ["Sexe", sexe ? (/^(f|femme|f[ée]minin)/i.test(sexe) ? "Féminin" : /^(m|h|homme|masculin)/i.test(sexe) ? "Masculin" : sexe) : null],
    ["Âge", age],
    ["Date de naissance", n && !Number.isNaN(n.getTime()) ? n.toLocaleDateString("fr-FR", { timeZone: "UTC" }) : null],
    ["N° dossier", txt("numeroDossier", "numero_dossier", "numDossier")],
    ["Téléphone", txt("telephone", "contact", "tel")],
    ["Adresse", txt("adresse")],
    ["Profession", txt("profession")],
    ["Personne à contacter", txt("contactUrgence", "personneAContacter")],
  ];
}

const temps = (v: string | null | undefined) => {
  const t = v ? new Date(v).getTime() : NaN;
  return Number.isNaN(t) ? 0 : t;
};
const jourDe = (e: ElementArchive) => {
  const t = temps(e.date);
  if (!t) return "";
  return e.heureMurale ? String(e.date).slice(0, 10) : new Date(t).toLocaleDateString("sv-SE");
};
const dateCourte = (e: ElementArchive) => {
  const t = temps(e.date);
  return t ? new Date(t).toLocaleDateString("fr-FR", e.heureMurale ? { timeZone: "UTC" } : {}) : "date non renseignée";
};
const dateLongue = (e: ElementArchive) => {
  const t = temps(e.date);
  if (!t) return "Date non renseignée";
  return new Date(t).toLocaleString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
    ...(e.avecHeure ? { hour: "2-digit", minute: "2-digit" } : {}),
    ...(e.heureMurale ? { timeZone: "UTC" } : {}),
  });
};
const typesDe = (e: ElementArchive) => (e.types?.length ? e.types : e.type ? [e.type] : []);
/** « 1 compte rendu », « 3 comptes rendus ». */
const pluriel = (n: number, mot: string) =>
  `${n} ${n > 1 ? mot.split(" ").map((m) => (/[sxz]$/.test(m) ? m : `${m}s`)).join(" ") : mot}`;
const initiales = (p: PatientArchive) => ((p.nom?.[0] ?? "") + (p.prenom?.[0] ?? "")).toUpperCase() || "?";

const COULEURS = [
  "bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700", "bg-teal-100 text-teal-700", "bg-rose-100 text-rose-700",
  "bg-amber-100 text-amber-800", "bg-indigo-100 text-indigo-700", "bg-lime-100 text-lime-800", "bg-orange-100 text-orange-700",
];
const couleurType = (type: string) => {
  let h = 0;
  for (const c of type) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COULEURS[h % COULEURS.length];
};
const TONS: Record<Ton, string> = {
  ok: "bg-emerald-100 text-emerald-700",
  attente: "bg-amber-100 text-amber-700",
  refus: "bg-red-100 text-red-700",
  neutre: "bg-slate-100 text-slate-600",
};

type Passage = { cle: string; tete: ElementArchive; elements: ElementArchive[] };

/** Regroupe les éléments d'un patient par passage, du plus récent au plus ancien. */
function passagesDe(elements: ElementArchive[]): Passage[] {
  const map = new Map<string, Passage>();
  for (const e of elements) {
    const cle = e.passage || `jour-${jourDe(e)}`;
    const p = map.get(cle);
    if (!p) map.set(cle, { cle, tete: e, elements: [e] });
    else {
      p.elements.push(e);
      if (temps(e.date) > temps(p.tete.date)) p.tete = e;
    }
  }
  return Array.from(map.values()).sort((a, b) => temps(b.tete.date) - temps(a.tete.date));
}

type NomIcone = "loupe" | "fleche" | "export" | "fermer" | "imprimer" | "boite" | "identite" | "document";
const TRACES: Record<NomIcone, ReactNode> = {
  loupe: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  fleche: <path d="m9 6 6 6-6 6" />,
  export: <><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></>,
  fermer: <><path d="M6 6l12 12" /><path d="M18 6 6 18" /></>,
  imprimer: <><path d="M7 9V4h10v5" /><rect x="4" y="9" width="16" height="7" rx="1.5" /><path d="M7 14h10v6H7z" /></>,
  boite: <><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" /><path d="M10 13h4" /></>,
  identite: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16c.6-1.5 1.7-2 3-2s2.4.5 3 2" /><path d="M15 10h3M15 14h3" /></>,
  document: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /><path d="M10 13h6M10 17h6" /></>,
};
function Icone({ nom, className = "h-5 w-5" }: { nom: NomIcone; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true">
      {TRACES[nom]}
    </svg>
  );
}

const pastille = "rounded-full px-2.5 py-1 text-[11px] font-bold";
const etiquette = "text-[11px] font-bold uppercase tracking-wider text-[#64748B]";
const champArchive = "rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm text-[#0F172A] outline-none transition-all focus:border-[#006A8C] focus:ring-4 focus:ring-[#006A8C]/10";

function FiltreArchive({ libelle, valeur, options, onChange }: { libelle: string; valeur: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className={etiquette}>{libelle}</span>
      <select value={valeur} onChange={(e) => onChange(e.target.value)} className={`${champArchive} max-w-[14rem]`}>
        <option value="">Tous</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

/** Onglets d'archives (ex. « Résultats validés » / « Annulées »). */
export function OngletsArchive<T extends string>({ onglets, actif, onChange }: { onglets: readonly (readonly [T, string])[]; actif: T; onChange: (v: T) => void }) {
  return (
    <div className="flex w-fit flex-wrap gap-1 rounded-xl bg-[#F1F5F9] p-1">
      {onglets.map(([v, t]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors ${v === actif ? "bg-[#006A8C] text-white shadow-sm" : "text-[#64748B] hover:bg-white"}`}>{t}</button>
      ))}
    </div>
  );
}

function BadgePriseEnCharge() {
  return <span className="inline-flex rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-700">Prise en charge</span>;
}

/* ─────────────────── Contenu d'un élément (briques) ─────────────────── */

/** Bloc titré, comme dans le détail de l'Endoscopie. */
export function SectionArchive({ titre, children, vide }: { titre: string; children?: ReactNode; vide?: boolean }) {
  return (
    <section className="break-inside-avoid rounded-xl border border-[#E2E8F0] bg-white p-4">
      <h4 className="mb-2 flex items-center gap-2 text-[12px] font-bold uppercase tracking-wider text-[#006A8C]">
        <Icone nom="document" className="h-4 w-4" />
        {titre}
      </h4>
      {vide ? <p className="text-sm italic text-[#94A3B8]">Non renseigné.</p> : children}
    </section>
  );
}

const estTechnique = (cle: string) => cle === "id" || cle === "uuid" || /(Id|_id|Ids|_ids|Token)$/.test(cle);
const estVide = (v: unknown): boolean =>
  v === null || v === undefined || v === "" ||
  (typeof v === "string" && UUID.test(v)) ||
  (Array.isArray(v) && v.every(estVide)) ||
  (typeof v === "object" && !Array.isArray(v) && Object.entries(v as object).every(([k, x]) => estTechnique(k) || estVide(x)));
const libelleAuto = (cle: string) =>
  cle.replace(/_/g, " ").replace(/([a-zà-ÿ])([A-Z])/g, "$1 $2").toLowerCase().replace(/^./, (c) => c.toUpperCase());

function Valeur({ v, libelles }: { v: unknown; libelles: Record<string, string> }): ReactNode {
  let x = v;
  if (typeof x === "string" && /^\s*[[{]/.test(x)) {
    try { x = JSON.parse(x); } catch { /* texte ordinaire */ }
  }
  if (typeof x === "boolean") return x ? "Oui" : "Non";
  if (typeof x === "number") return String(x);
  if (typeof x === "string") {
    if (!DATE_ISO.test(x) || Number.isNaN(new Date(x).getTime())) return x;
    return x.length === 10
      ? new Date(x).toLocaleDateString("fr-FR", { timeZone: "UTC" })
      : new Date(x).toLocaleString("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  if (Array.isArray(x)) {
    const elems = x.filter((e) => !estVide(e));
    if (elems.every((e) => typeof e !== "object")) return elems.map(String).join(", ");
    return <div className="space-y-2">{elems.map((e, i) => <div key={i} className="rounded-lg border border-[#E2E8F0] p-2"><ChampsArchive objet={e} libelles={libelles} /></div>)}</div>;
  }
  if (x && typeof x === "object") return <div className="rounded-lg border border-[#E2E8F0] p-2"><ChampsArchive objet={x} libelles={libelles} /></div>;
  return null;
}

/** Tous les champs renseignés d'un objet (libellé français donné, sinon déduit) ; identifiants techniques masqués. */
export function ChampsArchive({ objet, libelles = {}, exclure = [] }: { objet: unknown; libelles?: Record<string, string>; exclure?: string[] }) {
  const entrees = Object.entries((objet ?? {}) as Record<string, unknown>).filter(([k, v]) => !estTechnique(k) && !exclure.includes(k) && !estVide(v));
  if (!entrees.length) return <p className="text-sm italic text-[#94A3B8]">Non renseigné.</p>;
  return (
    <div className="divide-y divide-[#F1F5F9]">
      {entrees.map(([k, v]) => <LigneArchive key={k} libelle={libelles[k] ?? libelleAuto(k)}><Valeur v={v} libelles={libelles} /></LigneArchive>)}
    </div>
  );
}

/** Une ligne « libellé : valeur » ; rien n'est affiché si la valeur est vide. */
export function LigneArchive({ libelle, children }: { libelle: string; children?: ReactNode }) {
  if (children === null || children === undefined || children === "" || children === false) return null;
  return (
    <div className="grid grid-cols-1 gap-1 py-1.5 text-sm sm:grid-cols-[200px_1fr] sm:gap-3">
      <span className="font-semibold text-[#64748B]">{libelle}</span>
      <div className="min-w-0 whitespace-pre-line break-words text-[#0F172A]">{children}</div>
    </div>
  );
}

/** Lignes [libellé, valeur] renseignées, dans un bloc titré. */
export function LignesArchive({ titre, lignes }: { titre: string; lignes: [string, ReactNode][] }) {
  const pleines = lignes.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false);
  return (
    <SectionArchive titre={titre} vide={!pleines.length}>
      <div className="divide-y divide-[#F1F5F9]">{pleines.map(([k, v]) => <LigneArchive key={k} libelle={k}>{v}</LigneArchive>)}</div>
    </SectionArchive>
  );
}

/* ─────────────────────────── Détail d'un patient ─────────────────────────── */

function Repli({ ouvert, onBasculer, entete, children, niveau }: { ouvert: boolean; onBasculer: () => void; entete: ReactNode; children: ReactNode; niveau: 1 | 2 }) {
  return (
    <div className={niveau === 1 ? "overflow-hidden rounded-2xl border border-[#CFE3EA] bg-white shadow-sm" : "overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]"}>
      <button
        type="button"
        onClick={onBasculer}
        aria-expanded={ouvert}
        className={`flex w-full items-center gap-3 text-left transition-colors ${niveau === 1 ? "bg-gradient-to-r from-[#E6F2F6] to-white px-5 py-4 hover:from-[#D5EBF2]" : "px-4 py-3 hover:bg-white"}`}
      >
        <Icone nom="fleche" className={`h-5 w-5 text-[#006A8C] transition-transform ${ouvert ? "rotate-90" : ""}`} />
        <div className="min-w-0 flex-1">{entete}</div>
      </button>
      {ouvert && <div className={niveau === 1 ? "space-y-3 border-t border-[#E2E8F0] p-4" : "grid grid-cols-1 gap-3 border-t border-[#E2E8F0] p-3"}>{children}</div>}
    </div>
  );
}

export function DetailPatientArchive({
  service, elements, motElement, motPassage = "passage", complement, ficheDe, integre = false, onFermer,
}: {
  service: string;
  elements: ElementArchive[];
  motElement: string;
  motPassage?: string;
  /** Sections propres au service, sous les passages : [titre, contenu]. */
  complement?: [string, () => ReactNode][];
  /** Fiche du patient à l'Accueil, lue à l'ouverture quand la liste ne la contient pas. */
  ficheDe?: (patientId: string) => Promise<unknown>;
  /** Passages affichés directement dans une page, sans fenêtre ni identité. */
  integre?: boolean;
  onFermer?: () => void;
}) {
  const passages = useMemo(() => passagesDe(elements), [elements]);
  // Par défaut : le passage le plus récent et son premier élément sont dépliés.
  const [ouverts, setOuverts] = useState<Set<string>>(
    () => new Set(passages[0] ? [passages[0].cle, `${passages[0].cle}|${passages[0].elements[0].cle}`] : []),
  );
  const patient = passages[0]?.tete.patient;
  const idPatient = patient?.id;
  const [fiche, setFiche] = useState<unknown>(null);
  useEffect(() => {
    if (!idPatient || !ficheDe) return;
    let annule = false;
    ficheDe(idPatient).then((f) => { if (!annule) setFiche(f); }).catch(() => {});
    return () => { annule = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idPatient]);

  useEffect(() => {
    if (integre) return;
    // Une fenêtre ouverte par-dessus (annulation, correction…) garde la touche Échap pour elle.
    const f = (e: KeyboardEvent) => {
      if (e.key === "Escape" && document.querySelectorAll('[role="dialog"]').length <= 1) onFermer?.();
    };
    document.addEventListener("keydown", f);
    const debordement = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", f);
      document.body.style.overflow = debordement;
    };
  }, [onFermer, integre]);

  if (!patient || typeof document === "undefined") return null;

  const basculer = (cle: string) =>
    setOuverts((o) => {
      const n = new Set(o);
      if (n.has(cle)) n.delete(cle);
      else n.add(cle);
      return n;
    });
  const toutDeplier = () =>
    setOuverts(new Set([
      ...passages.flatMap((p) => [p.cle, ...p.elements.map((e) => `${p.cle}|${e.cle}`)]),
      ...(complement ?? []).map(([t]) => `plus|${t}`),
    ]));
  const imprimer = () => {
    toutDeplier();
    // Laisse le temps aux éléments dépliés de charger leur contenu avant l'impression.
    setTimeout(() => window.print(), 2500);
  };
  const connues = (patient.infos ?? []).filter(([, v]) => v);
  const infos = [...connues, ...infosPatientArchive(fiche).filter(([k, v]) => v && !connues.some(([c]) => c === k))];

  const corps = (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
          <button type="button" onClick={toutDeplier} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-bold text-[#006A8C] hover:bg-[#F0F7FA]">Tout déplier</button>
          <button type="button" onClick={() => setOuverts(new Set())} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-bold text-[#64748B] hover:bg-[#F8FAFC]">Tout replier</button>
        </div>

        {passages.map((p, i) => (
          <Repli
            key={p.cle}
            niveau={1}
            ouvert={ouverts.has(p.cle)}
            onBasculer={() => basculer(p.cle)}
            entete={
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-block text-base font-extrabold text-[#0F172A] first-letter:uppercase">{dateLongue(p.tete)}</span>
                {i === 0 && passages.length > 1 && <span className="rounded-full bg-[#006A8C] px-2 py-0.5 text-[10px] font-bold uppercase text-white">Le plus récent</span>}
                <span className="flex flex-wrap gap-1.5">
                  {Array.from(new Set(p.elements.flatMap(typesDe))).map((t) => (
                    <span key={t} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${couleurType(t)}`}>{t}</span>
                  ))}
                </span>
              </div>
            }
          >
            {p.elements.map((e) => {
              const cle = `${p.cle}|${e.cle}`;
              return (
                <Repli
                  key={cle}
                  niveau={2}
                  ouvert={ouverts.has(cle)}
                  onBasculer={() => basculer(cle)}
                  entete={
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${couleurType(e.type)}`}>{e.type}</span>
                      {e.resume && <span className="text-[#64748B]">{e.resume}</span>}
                      {e.statut && <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${TONS[e.statut.ton]}`}>{e.statut.texte}</span>}
                    </div>
                  }
                >
                  {e.contenu()}
                </Repli>
              );
            })}
          </Repli>
        ))}

        {(complement ?? []).map(([titre, rendu]) => (
          <Repli
            key={titre}
            niveau={1}
            ouvert={ouverts.has(`plus|${titre}`)}
            onBasculer={() => basculer(`plus|${titre}`)}
            entete={<span className="text-base font-extrabold text-[#0F172A]">{titre}</span>}
          >
            {rendu()}
          </Repli>
        ))}
    </>
  );
  if (integre) return <div className="space-y-4">{corps}</div>;

  return createPortal(
    <div
      id="archive-patient"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-2 sm:p-4 print:static print:block print:bg-white print:p-0"
      onClick={(e) => e.target === e.currentTarget && onFermer?.()}
    >
      <style>{`@media print { body > *:not(#archive-patient) { display: none !important; } html, body { height: auto !important; overflow: visible !important; } }`}</style>
      <div role="dialog" aria-modal="true" aria-label={`Archive de ${patient.nom} ${patient.prenom ?? ""}`} className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-[#F4F7FA] shadow-2xl print:max-h-none print:max-w-none print:overflow-visible print:shadow-none">
        <div className="bg-gradient-to-r from-[#004A66] to-[#0A7EA4] px-6 py-5 text-white">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-xl font-extrabold">{initiales(patient)}</div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">Archive {service}</p>
                <h3 className="truncate text-2xl font-extrabold text-white">{patient.nom} {patient.prenom}</h3>
                <p className="text-sm text-white/80">{pluriel(passages.length, motPassage)} · {pluriel(elements.length, motElement)}</p>
              </div>
            </div>
            <button type="button" onClick={onFermer} aria-label="Fermer" className="rounded-xl p-1 text-white/80 hover:bg-white/10 hover:text-white print:hidden">
              <Icone nom="fermer" className="h-6 w-6" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6 print:overflow-visible">
          {(infos.length > 0 || patient.priseEnCharge) && (
            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-wider text-[#006A8C]">
                  <Icone nom="identite" className="h-[18px] w-[18px]" />
                  Identité du patient
                </h4>
                {patient.priseEnCharge && <BadgePriseEnCharge />}
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4">
                {infos.map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">{k}</p>
                    <p className="break-words text-sm font-semibold text-[#0F172A]">{v}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {corps}
        </div>

        <div className="flex justify-end gap-3 border-t border-[#E2E8F0] bg-white px-6 py-3 print:hidden">
          <button type="button" onClick={onFermer} className="rounded-xl px-5 py-2 text-sm font-bold text-[#64748B] hover:bg-[#F8FAFC]">Fermer</button>
          <button type="button" onClick={imprimer} className="inline-flex items-center gap-1.5 rounded-xl bg-[#006A8C] px-5 py-2 text-sm font-bold text-white hover:bg-[#005A78]">
            <Icone nom="imprimer" className="h-[18px] w-[18px]" />
            Imprimer tout le dossier
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ─────────────────────────── Page d'archives ─────────────────────────── */

const FILTRES_VIDES = { q: "", du: "", au: "", type: "" };
const SANS_FILTRE: [string, string][] = [];
const PAR_PAGE = 50;

export default function ArchiveModele({
  service, elements, chargement = false, erreur, motElement = "examen", motPassage = "passage", libelleType = "Examen",
  exemples = "Nom du patient, examen, conclusion, médecin…", filtres = SANS_FILTRE, ficheDe, onglets, sansPeriode = false, actions, complement,
}: {
  /** Nom du service, affiché dans le détail (« Archive Laboratoire »). */
  service: string;
  elements: ElementArchive[];
  chargement?: boolean;
  erreur?: string | null;
  motElement?: string;
  motPassage?: string;
  libelleType?: string;
  exemples?: string;
  /** Filtres propres au service : [clé dans « criteres », libellé]. Les choix viennent des données. */
  filtres?: [string, string][];
  /** Fiche du patient à l'Accueil, lue à l'ouverture du détail quand la liste ne la contient pas. */
  ficheDe?: (patientId: string) => Promise<unknown>;
  onglets?: ReactNode;
  /** Le service fournit sa propre période (ex. avec les heures) : Du / Au masqués. */
  sansPeriode?: boolean;
  /** Boutons du service. En fonction : reçoit les éléments affichés et remplace le bouton « Exporter ». */
  actions?: ReactNode | ((visibles: ElementArchive[]) => ReactNode);
  complement?: (patient: PatientArchive) => [string, () => ReactNode][];
}) {
  const [f, setF] = useState(FILTRES_VIDES);
  const [plus, setPlus] = useState<Record<string, string>>({});
  const [patientOuvert, setPatientOuvert] = useState<string | null>(null);
  const [limite, setLimite] = useState(PAR_PAGE);

  const types = useMemo(() => Array.from(new Set(elements.flatMap(typesDe))).sort((a, b) => a.localeCompare(b, "fr")), [elements]);
  const optionsPlus = useMemo(
    () => filtres
      .map(([cle, libelle]) => ({ cle, libelle, choix: Array.from(new Set(elements.map((e) => e.criteres?.[cle] ?? "").filter(Boolean))).sort((a, b) => a.localeCompare(b, "fr")) }))
      .filter((o) => o.choix.length > 1),
    [elements, filtres],
  );
  const index = useMemo(
    () => new Map(elements.map((e) => [e, sansAccents([
      e.patient.nom, e.patient.prenom, ...(e.patient.infos ?? []).map(([, v]) => v), e.type, ...typesDe(e), e.resume, e.statut?.texte, dateCourte(e), e.texte,
    ].filter(Boolean).join(" "))])),
    [elements],
  );
  const visibles = useMemo(() => {
    const mots = sansAccents(f.q).split(/\s+/).filter(Boolean);
    return elements.filter((e) => {
      const jour = jourDe(e);
      if (f.du && (!jour || jour < f.du)) return false;
      if (f.au && (!jour || jour > f.au)) return false;
      if (f.type && !typesDe(e).includes(f.type)) return false;
      if (Object.entries(plus).some(([cle, v]) => v && e.criteres?.[cle] !== v)) return false;
      const t = index.get(e) ?? "";
      return mots.every((m) => t.includes(m));
    });
  }, [elements, f, plus, index]);

  // Une seule ligne par patient, du plus récemment vu au plus ancien.
  const groupes = useMemo(() => {
    const map = new Map<string, ElementArchive[]>();
    for (const e of visibles) {
      const g = map.get(e.patient.id);
      if (g) g.push(e);
      else map.set(e.patient.id, [e]);
    }
    return Array.from(map.entries())
      .map(([id, liste]) => ({ id, liste, passages: passagesDe(liste) }))
      .sort((a, b) => temps(b.passages[0].tete.date) - temps(a.passages[0].tete.date));
  }, [visibles]);

  // Le détail montre tout le parcours du patient, même ce que les filtres de la liste masquent.
  const duPatient = useMemo(() => (patientOuvert ? elements.filter((e) => e.patient.id === patientOuvert) : []), [elements, patientOuvert]);
  const actifs = Object.values(f).some(Boolean) || Object.values(plus).some(Boolean);
  const changer = (p: Partial<typeof FILTRES_VIDES>) => {
    setF((x) => ({ ...x, ...p }));
    setLimite(PAR_PAGE);
  };

  const exporter = () => {
    const lignes = [
      ["Date", "Patient", libelleType, "Précisions", "Statut"],
      ...visibles.map((e) => [dateCourte(e), `${e.patient.nom} ${e.patient.prenom ?? ""}`.trim(), e.type, e.resume ?? "", e.statut?.texte ?? ""]),
    ];
    const csv = lignes.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `archives-${new Date().toLocaleDateString("sv-SE")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <section className="rounded-3xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        {onglets && <div className="mb-4">{onglets}</div>}
        <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
          <label className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className={etiquette}>Rechercher dans l&apos;archive</span>
            <span className="relative block">
              <Icone nom="loupe" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#94A3B8]" />
              <input type="search" value={f.q} onChange={(e) => changer({ q: e.target.value })} placeholder={exemples} className={`${champArchive} w-full`} style={{ paddingLeft: "2.5rem" }} />
            </span>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            {!sansPeriode && <>
            <label className="flex flex-col gap-1.5">
              <span className={etiquette}>Du</span>
              <input type="date" value={f.du} onChange={(e) => changer({ du: e.target.value })} className={champArchive} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={etiquette}>Au</span>
              <input type="date" value={f.au} onChange={(e) => changer({ au: e.target.value })} className={champArchive} />
            </label>
            </>}
            {types.length > 1 && <FiltreArchive libelle={libelleType} valeur={f.type} options={types} onChange={(type) => changer({ type })} />}
            {optionsPlus.map((o) => (
              <FiltreArchive key={o.cle} libelle={o.libelle} valeur={plus[o.cle] ?? ""} options={o.choix} onChange={(v) => { setPlus((x) => ({ ...x, [o.cle]: v })); setLimite(PAR_PAGE); }} />
            ))}
            {actifs && (
              <button type="button" onClick={() => { changer(FILTRES_VIDES); setPlus({}); }} className="rounded-xl px-3 py-2.5 text-sm font-bold text-[#64748B] hover:bg-[#F1F5F9]">Effacer</button>
            )}
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-lg font-bold text-[#0F172A]">{pluriel(groupes.length, "patient")}</h2>
            <span className="text-sm text-[#64748B]">· {pluriel(visibles.length, motElement)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {typeof actions === "function" ? actions(visibles) : actions}
            {typeof actions !== "function" && <button type="button" onClick={exporter} disabled={!visibles.length} className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40">
              <Icone nom="export" className="h-[18px] w-[18px]" />
              Exporter
            </button>}
          </div>
        </div>

        {erreur && <p className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{erreur}</p>}

        {chargement && !elements.length ? (
          <div className="animate-pulse space-y-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-2xl bg-[#F1F5F9]" />)}</div>
        ) : !groupes.length ? (
          <div className="py-14 text-center text-sm text-[#64748B]">
            <Icone nom="boite" className="mx-auto mb-2 h-12 w-12 opacity-30" />
            {actifs ? "Aucun dossier trouvé pour ces critères." : "Aucun dossier archivé pour le moment."}
          </div>
        ) : (
          <ul className="space-y-3">
            {groupes.slice(0, limite).map((g) => {
              const { patient } = g.passages[0].tete;
              const noms = Array.from(new Set(g.liste.flatMap(typesDe)));
              const statuts = new Map<string, { ton: Ton; n: number }>();
              g.liste.forEach((e) => {
                if (e.statut) statuts.set(e.statut.texte, { ton: e.statut.ton, n: (statuts.get(e.statut.texte)?.n ?? 0) + 1 });
              });
              return (
                <li key={g.id}>
                  <button
                    type="button"
                    onClick={() => setPatientOuvert(g.id)}
                    className={`group flex w-full flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left transition-all hover:border-[#006A8C]/40 hover:shadow-md sm:flex-row sm:items-center ${patient.priseEnCharge ? "border-l-4 border-l-purple-500" : ""}`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#E6F2F6] text-base font-extrabold text-[#006A8C]">{initiales(patient)}</div>
                      <div className="min-w-0">
                        <p className="truncate text-base font-bold text-[#0F172A]">{patient.nom} <span className="font-semibold text-[#334155]">{patient.prenom}</span></p>
                        <p className="text-xs text-[#64748B]">
                          Le plus récent : {dateCourte(g.passages[0].tete)} · {pluriel(g.passages.length, motPassage)} · {pluriel(g.liste.length, motElement)}
                        </p>
                        {patient.priseEnCharge && <span className="mt-1 inline-block"><BadgePriseEnCharge /></span>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 sm:max-w-[40%] sm:justify-end">
                      {noms.slice(0, 4).map((n) => <span key={n} className={`${pastille} ${couleurType(n)}`}>{n}</span>)}
                      {noms.length > 4 && <span className={`${pastille} bg-slate-100 text-slate-600`}>+{noms.length - 4}</span>}
                    </div>
                    <div className="flex shrink-0 items-center gap-3 sm:justify-end">
                      <span className="flex flex-col items-start gap-1 sm:items-end">
                        {Array.from(statuts).slice(0, 3).map(([t, s]) => <span key={t} className={`${pastille} ${TONS[s.ton]}`}>{t}{s.n > 1 ? ` (${s.n})` : ""}</span>)}
                      </span>
                      <Icone nom="fleche" className="h-5 w-5 text-[#94A3B8] transition-transform group-hover:translate-x-0.5 group-hover:text-[#006A8C]" />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {groupes.length > limite && (
          <button type="button" onClick={() => setLimite((n) => n + PAR_PAGE)} className="mt-4 w-full rounded-xl border border-[#E2E8F0] py-2.5 text-sm font-bold text-[#006A8C] hover:bg-[#F0F7FA]">
            Afficher plus de patients ({groupes.length - limite} de plus)
          </button>
        )}
      </section>

      {duPatient.length > 0 && (
        <DetailPatientArchive
          key={patientOuvert}
          service={service}
          elements={duPatient}
          motElement={motElement}
          motPassage={motPassage}
          ficheDe={ficheDe}
          complement={complement?.(duPatient[0].patient)}
          onFermer={() => setPatientOuvert(null)}
        />
      )}
    </div>
  );
}
