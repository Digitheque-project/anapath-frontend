import { isPathologisteUser, isTechnicienUser, peutSaisirResultat, peutValiderResultat } from './roles';
import { statusLabel } from './statusLabels';

type Utilisateur = { roleName?: string | null; permissions?: string[] | null } | null | undefined;

export interface Retour {
  action?: string;
  date?: string;
  par?: string | null;
  motif?: string;
  rdvDate?: string | null;
  avant?: { statut?: string } | null;
}

export interface DemandeEtape {
  statut: string;
  typeExamen: string;
  examenSpeculum?: unknown;
  examenMacroscopique?: unknown;
  diagnosticCytoponction?: { validatedAt?: string | null } | null;
  historique?: Retour[] | null;
}

/** Dernière recoupe ou dernier reprélèvement pas encore refait, sinon null. */
export function retourAFaire(d: DemandeEtape): Retour | null {
  if (d.statut !== 'EN_COURS' && d.statut !== 'EN_ATTENTE_DIAGNOSTIC') return null;
  const dernier = (Array.isArray(d.historique) ? d.historique : [])
    .filter((e) => e?.action === 'RECOUPE' || e?.action === 'REPRELEVEMENT')
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))[0];
  if (!dernier) return null;
  // Demandé à l'étape du diagnostic : refait dès que le diagnostic est validé.
  const diagnostic = d.diagnosticCytoponction?.validatedAt;
  if (dernier.avant?.statut === 'EN_ATTENTE_DIAGNOSTIC' && diagnostic && diagnostic > String(dernier.date ?? '')) return null;
  return dernier;
}

export interface Etape {
  /** Statut affiché : ce qui reste à faire. */
  libelle: string;
  /** Texte du bouton. */
  action: string;
  icone: string;
  autorise: boolean;
  /** Affiché quand l'utilisateur ne peut pas faire cette étape. */
  reserve: string;
}

/**
 * Étape réelle d'un examen (21/12/2026) : le statut et le bouton viennent de la
 * même règle, sur le tableau de bord comme dans le fil de travail. Avant, le
 * tableau de bord proposait « Saisir le résultat » même quand le spéculum, la
 * macroscopie ou l'examen technique n'étaient pas faits.
 */
export function prochaineEtape(d: DemandeEtape, user?: Utilisateur): Etape {
  const e = etapeDe(d, user);
  if (d.statut !== 'EN_COURS' || !retourAFaire(d)) return e;
  return { ...e, libelle: e.libelle.replace('à faire', 'à refaire'), action: e.action.replace(/^Faire/, 'Refaire') };
}

function etapeDe(d: DemandeEtape, user?: Utilisateur): Etape {
  const technicien = isTechnicienUser(user);
  const pathologiste = isPathologisteUser(user);
  switch (d.statut) {
    case 'CREEE':
      return { libelle: statusLabel(d.statut), action: 'Accepter ou refuser la demande', icone: 'inbox', autorise: technicien, reserve: 'Demande à accepter par le technicien.' };
    case 'EN_ATTENTE_DIAGNOSTIC':
      return { libelle: 'Diagnostic à remplir', action: 'Remplir le diagnostic', icone: 'biotech', autorise: pathologiste, reserve: 'Étape réservée au pathologiste.' };
    case 'EN_COURS':
      if (d.typeExamen === 'FCV_PAP' && !d.examenSpeculum) {
        return { libelle: 'Spéculum à faire', action: "Faire l'examen au spéculum", icone: 'visibility', autorise: technicien, reserve: 'Étape réservée au technicien.' };
      }
      if (!d.examenMacroscopique) {
        return { libelle: 'Macroscopie à faire', action: "Faire l'examen macroscopique", icone: 'zoom_in', autorise: technicien || pathologiste, reserve: 'Étape réservée au technicien et au pathologiste.' };
      }
      return { libelle: 'Examen technique à faire', action: "Faire l'examen technique", icone: 'science', autorise: technicien || pathologiste, reserve: 'Étape réservée au technicien et au pathologiste.' };
    case 'EN_ATTENTE_VALIDATION':
      return peutValiderResultat(user)
        ? { libelle: 'Résultat à valider', action: 'Vérifier et valider le résultat', icone: 'check_circle', autorise: true, reserve: '' }
        : { libelle: 'Résultat à valider', action: 'Modifier le résultat', icone: 'edit_note', autorise: peutSaisirResultat(user), reserve: 'Réservé au secrétariat, au technicien et au pathologiste.' };
    case 'EN_ATTENTE_PATHOLOGUE':
    case 'EN_ATTENTE':
      return { libelle: 'Résultat à saisir', action: "Saisir le résultat d'examen", icone: 'edit_note', autorise: peutSaisirResultat(user), reserve: 'Réservé au secrétariat, au technicien et au pathologiste.' };
    default:
      return { libelle: statusLabel(d.statut), action: '', icone: 'lock', autorise: false, reserve: '' };
  }
}

/** Statut lisible d'un examen, étape exacte comprise. */
export function etapeLabel(d: DemandeEtape): string {
  return prochaineEtape(d).libelle;
}
