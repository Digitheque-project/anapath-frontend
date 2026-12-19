/**
 * Archives : une seule entrée par patient. Tous ses passages dans le service sont
 * regroupés, du plus récent au plus ancien ; les patients sont classés par la date
 * de leur dernière archive, de la plus récente à la plus ancienne.
 */
export interface GroupePatient<T> {
  cle: string;
  /** Archive la plus récente du patient (affichée sur la ligne). */
  derniere: T;
  /** Toutes ses archives, de la plus récente à la plus ancienne (derniere = elements[0]). */
  elements: T[];
  /** Date de la dernière archive (ms), pour le tri. */
  date: number;
}

const temps = (v: unknown): number => {
  if (!v) return 0;
  const t = new Date(v as string).getTime();
  return Number.isFinite(t) ? t : 0;
};

export function regrouperParPatient<T>(
  elements: T[],
  clePatient: (e: T) => string | null | undefined,
  dateDe: (e: T) => unknown,
): GroupePatient<T>[] {
  const groupes = new Map<string, T[]>();
  elements.forEach((e, i) => {
    // Sans patient identifié : entrée seule (jamais fusionnée avec une autre).
    const cle = clePatient(e) || `__seul_${i}`;
    const liste = groupes.get(cle);
    if (liste) liste.push(e);
    else groupes.set(cle, [e]);
  });
  return Array.from(groupes.entries())
    .map(([cle, liste]) => {
      const tries = [...liste].sort((a, b) => temps(dateDe(b)) - temps(dateDe(a)));
      return { cle, derniere: tries[0], elements: tries, date: temps(dateDe(tries[0])) };
    })
    .sort((a, b) => b.date - a.date);
}

/** Vrai si la date est dans l'intervalle [debut, fin] (AAAA-MM-JJ, bornes incluses, vides = ouvertes). */
export function dansIntervalle(v: unknown, debut: string, fin: string): boolean {
  if (!debut && !fin) return true;
  const t = temps(v);
  if (!t) return false;
  if (debut && t < new Date(`${debut}T00:00:00`).getTime()) return false;
  if (fin && t > new Date(`${fin}T23:59:59.999`).getTime()) return false;
  return true;
}
