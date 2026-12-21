import { retourAFaire, type DemandeEtape } from '@/lib/prochaineEtape';

/**
 * Recoupe ou reprélèvement encore à refaire (21/12/2026) : bien visible, avec
 * le motif du médecin, pour que le technicien sache quoi reprendre et pourquoi.
 * `compact` : sous le statut, dans les listes.
 */
export default function RetourAFaire({ demande, compact = false }: { demande: DemandeEtape; compact?: boolean }) {
  const r = retourAFaire(demande);
  if (!r) return null;
  const titre = r.action === 'RECOUPE' ? 'Recoupe à refaire' : 'Reprélèvement à refaire';
  if (compact) {
    return (
      <div className="mt-1.5 max-w-[240px] rounded-lg border border-red-200 bg-white px-2 py-1.5 text-left">
        <p className="flex items-center gap-1 text-[11px] font-bold text-red-700">
          <span className="material-symbols-outlined text-sm">replay</span>
          {titre}
        </p>
        <p title={r.motif} className="line-clamp-3 whitespace-normal break-words text-[11px] text-slate-700">Motif : {r.motif || 'non précisé'}</p>
      </div>
    );
  }
  const quand = r.date ? new Date(r.date) : null;
  return (
    <div className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4" role="alert">
      <p className="flex items-center gap-2 text-sm font-bold text-red-800">
        <span className="material-symbols-outlined text-lg">replay</span>
        {titre}
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800"><strong>Motif :</strong> {r.motif || 'non précisé'}</p>
      {r.rdvDate && <p className="mt-1 text-sm text-slate-800"><strong>Rendez-vous du patient :</strong> {r.rdvDate.slice(0, 10).split('-').reverse().join('/')}</p>}
      <p className="mt-1 text-xs text-slate-600">
        Demandé{r.par ? ` par ${r.par}` : ''}
        {quand ? ` le ${quand.toLocaleDateString('fr-FR')} à ${quand.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : ''}
      </p>
    </div>
  );
}
