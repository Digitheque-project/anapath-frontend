'use client';

import { useState } from 'react';
import axios from 'axios';
import { API_BASE } from '@/lib/api';
import FloatingModal from '@/components/FloatingModal';

/**
 * Retours en arrière de l'Anapath (CHU, 20/12/2026) :
 * - recoupe : l'examen repart à l'examen technique ;
 * - reprélèvement : l'examen repart à l'examen macroscopique, le service
 *   prescripteur est prévenu (motif + date du rendez-vous si le patient revient) ;
 * - relecture : une deuxième version du compte rendu est écrite.
 * Rien n'est effacé : chaque action ajoute une entrée à l'historique.
 */

export type EntreeHistorique = {
  action?: string;
  date?: string;
  par?: string | null;
  motif?: string;
  rdvDate?: string | null;
  avant?: {
    statut?: string;
    examenMacroscopique?: { compteRendu?: string; validatedByName?: string | null } | null;
    examenTechnique?: { compteRendu?: string; validatedByName?: string | null } | null;
    resultatDetails?: string | null;
    resultatConclusion?: string | null;
    validatedByName?: string | null;
    validatedAt?: string | null;
  };
};

type Utilisateur = { roleName?: string | null; permissions?: string[] | null } | null | undefined;

const roleDe = (u: Utilisateur) => String(u?.roleName ?? '');
const peut = (u: Utilisateur, p: string) => Array.isArray(u?.permissions) && u!.permissions!.includes(p);

/** Médecin : pathologiste, biologiste, médecin (recoupe, reprélèvement). */
export function estMedecinAnapath(u: Utilisateur): boolean {
  return /patholog|biolog|m[ée]decin/i.test(roleDe(u)) || peut(u, 'anapath:validate');
}

/** Relecture : biologiste, médecin, technicien. */
export function peutRelireAnapath(u: Utilisateur): boolean {
  return estMedecinAnapath(u) || /technicien/i.test(roleDe(u));
}

const LIBELLE_ACTION: Record<string, string> = {
  RECOUPE: 'Recoupe demandée',
  REPRELEVEMENT: 'Reprélèvement demandé',
  RELECTURE: 'Relecture — nouvelle version du compte rendu',
};

const dateHeure = (d?: string | null) =>
  d
    ? `${new Date(d).toLocaleDateString('fr-FR')} à ${new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
    : '';

const jour = (d?: string | null) => {
  if (!d) return '';
  const [a, m, j] = d.slice(0, 10).split('-');
  return j ? `${j}/${m}/${a}` : d;
};

function Bloc({ titre, texte }: { titre: string; texte?: string | null }) {
  if (!texte || !String(texte).trim()) return null;
  return (
    <div className="mt-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{titre}</p>
      <p className="whitespace-pre-wrap text-sm text-slate-700">{texte}</p>
    </div>
  );
}

/** Parcours de l'examen : chaque retour en arrière et chaque ancienne version. */
export function HistoriqueAnapath({ historique }: { historique?: EntreeHistorique[] | null }) {
  const [ouvert, setOuvert] = useState<number | null>(null);
  const liste = Array.isArray(historique) ? historique : [];
  if (liste.length === 0) return null;
  return (
    <section className="mb-6 rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-violet-900">
        <span className="material-symbols-outlined text-sm">history</span>
        Parcours de l&apos;examen ({liste.length})
      </p>
      <ol className="space-y-2">
        {liste.map((e, i) => {
          const avant = e.avant ?? {};
          const aDesComptesRendus =
            avant.resultatDetails || avant.resultatConclusion || avant.examenTechnique?.compteRendu || avant.examenMacroscopique?.compteRendu;
          return (
            <li key={i} className="rounded-xl border border-violet-100 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-violet-900">
                  {i + 1}. {LIBELLE_ACTION[e.action ?? ''] ?? e.action}
                </p>
                <p className="text-xs text-slate-500">
                  {dateHeure(e.date)}
                  {e.par ? ` — ${e.par}` : ''}
                </p>
              </div>
              {e.motif && <p className="mt-1 text-sm text-slate-700">Motif : {e.motif}</p>}
              {e.rdvDate && <p className="text-sm text-slate-700">Rendez-vous du patient : {jour(e.rdvDate)}</p>}
              {aDesComptesRendus && (
                <button
                  type="button"
                  onClick={() => setOuvert(ouvert === i ? null : i)}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline"
                >
                  <span className="material-symbols-outlined text-sm">{ouvert === i ? 'expand_less' : 'expand_more'}</span>
                  {ouvert === i ? 'Masquer' : 'Voir'} les comptes rendus écrits avant cette action
                </button>
              )}
              {ouvert === i && (
                <div className="mt-2 rounded-lg bg-slate-50 p-3">
                  <Bloc titre="Examen macroscopique" texte={avant.examenMacroscopique?.compteRendu} />
                  <Bloc titre="Examen technique" texte={avant.examenTechnique?.compteRendu} />
                  <Bloc titre="Résultat" texte={avant.resultatDetails} />
                  <Bloc titre="Conclusion" texte={avant.resultatConclusion} />
                  {avant.validatedByName && (
                    <p className="mt-2 text-[11px] text-slate-500">
                      Validé par {avant.validatedByName}
                      {avant.validatedAt ? ` le ${dateHeure(avant.validatedAt)}` : ''}
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Boutons « Recoupe » et « Reprélèvement » avec leur fenêtre (motif obligatoire). */
export function BoutonsRetourAnapath({ requestId, onFait }: { requestId: string; onFait: () => void }) {
  const [action, setAction] = useState<'recoupe' | 'reprelevement' | null>(null);
  const [motif, setMotif] = useState('');
  const [doitRevenir, setDoitRevenir] = useState(false);
  const [rdvDate, setRdvDate] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');

  const ouvrir = (a: 'recoupe' | 'reprelevement') => {
    setAction(a);
    setMotif('');
    setDoitRevenir(false);
    setRdvDate('');
    setErreur('');
  };

  const valide = motif.trim() !== '' && (!doitRevenir || rdvDate !== '');

  const confirmer = async () => {
    if (!action || !valide) return;
    setEnCours(true);
    setErreur('');
    try {
      await axios.post(`${API_BASE}/anapath/${requestId}/${action}`, {
        motif: motif.trim(),
        ...(action === 'reprelevement' && doitRevenir ? { rdvDate } : {}),
      });
      setAction(null);
      onFait();
    } catch (e) {
      const m = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
      setErreur(typeof m === 'string' && m ? m : "La demande n'a pas pu être enregistrée. Réessayez.");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => ouvrir('recoupe')}
        className="flex items-center gap-2 rounded-full border border-orange-300 bg-orange-50 px-4 h-10 text-sm font-bold text-orange-800 hover:bg-orange-100"
        title="Refaire l'examen technique (rien n'est effacé)"
      >
        <span className="material-symbols-outlined text-[18px]">content_cut</span>
        Demander une recoupe
      </button>
      <button
        type="button"
        onClick={() => ouvrir('reprelevement')}
        className="flex items-center gap-2 rounded-full border border-red-300 bg-red-50 px-4 h-10 text-sm font-bold text-red-800 hover:bg-red-100"
        title="Refaire depuis l'examen macroscopique ; le service prescripteur est prévenu"
      >
        <span className="material-symbols-outlined text-[18px]">replay</span>
        Demander un reprélèvement
      </button>

      {action && (
        <FloatingModal
          open
          onClose={() => setAction(null)}
          icon={action === 'recoupe' ? 'content_cut' : 'replay'}
          title={action === 'recoupe' ? 'Demander une recoupe' : 'Demander un reprélèvement'}
          maxWidthPx={520}
          bodyClassName="p-4 space-y-3"
        >
          <p className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600">
            {action === 'recoupe'
              ? "L'examen repart à l'examen technique. L'examen macroscopique est gardé. Les comptes rendus déjà écrits restent dans le parcours de l'examen."
              : "L'examen repart à l'examen macroscopique. Le service prescripteur reçoit le motif (et la date du rendez-vous si le patient doit revenir). Rien n'est effacé."}
          </p>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
            Motif <span className="text-red-500">*</span>
          </label>
          <textarea
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-slate-300 p-2 text-sm outline-none focus:ring-2 focus:ring-[#006A8C]/20"
            placeholder={action === 'recoupe' ? 'Ex. : coupe insuffisante, artefacts…' : 'Ex. : prélèvement insuffisant, mal fixé…'}
          />
          {action === 'reprelevement' && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={doitRevenir} onChange={(e) => setDoitRevenir(e.target.checked)} />
                Le patient doit revenir pour le reprélèvement
              </label>
              {doitRevenir && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                    Date du rendez-vous <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={rdvDate}
                    onChange={(e) => setRdvDate(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 p-2 text-sm"
                  />
                </div>
              )}
            </div>
          )}
          {erreur && <p className="text-sm text-red-600">{erreur}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAction(null)}
              className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={confirmer}
              disabled={!valide || enCours}
              className={`rounded-full px-5 py-2 text-sm font-semibold ${
                valide && !enCours ? 'bg-[#006A8C] text-white hover:opacity-90' : 'cursor-not-allowed bg-gray-300 text-gray-500'
              }`}
            >
              {enCours ? 'Envoi…' : 'Confirmer'}
            </button>
          </div>
        </FloatingModal>
      )}
    </>
  );
}
