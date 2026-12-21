'use client';

/**
 * Déroulé complet d'un examen d'anatomie pathologique, étape par étape, avec
 * l'auteur et l'heure de chacune (28/11/2026) : prescription, prélèvement,
 * examen au spéculum, examen technique (compte rendu du technicien), diagnostic
 * de cytoponction, résultat, validation, annulation. Avant, l'archive ne
 * montrait que le résultat : le compte rendu technique était introuvable.
 */

import { formatDateTime } from '@/lib/dateFormat';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Libre = Record<string, any>;

export type EtapeCle = 'prescription' | 'prelevement' | 'speculum' | 'macroscopique' | 'technique' | 'diagnostic' | 'resultat' | 'validation' | 'annulation';

const texte = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  return '';
};

/** Urgence en clair (le code TRES_URGENT ne doit jamais s'afficher). */
const libelleUrgence = (v: unknown): string => {
  const u = texte(v).toUpperCase();
  if (!u) return '';
  if (u === 'STAT' || u === 'TRES_URGENT' || u === 'TRES_URGENTE') return 'Très urgente';
  if (u === 'URGENT' || u === 'URGENTE') return 'Urgente';
  if (u === 'NORMAL' || u === 'NORMALE') return 'Normale';
  return texte(v);
};

/** Identifiant technique reçu à la place du numéro d'ordre : jamais affiché. */
const estIdentifiant = (v: unknown): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(texte(v));

function Champs({ items }: { items: [string, unknown][] }) {
  const visibles = items.map(([k, v]) => [k, texte(v)] as const).filter(([, v]) => v);
  if (!visibles.length) return <p className='text-xs italic text-slate-400'>Aucune information saisie.</p>;
  return (
    <dl className='grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2'>
      {visibles.map(([k, v]) => (
        <div key={k} className={v.length > 70 ? 'sm:col-span-2' : ''}>
          <dt className='text-[11px] font-semibold uppercase tracking-wide text-slate-500'>{k}</dt>
          <dd className='whitespace-pre-wrap break-words text-sm text-slate-800'>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Etape({ numero, titre, icone, auteur, quand, children, couleur = 'slate' }: {
  numero: number;
  titre: string;
  icone: string;
  auteur?: unknown;
  quand?: unknown;
  children: React.ReactNode;
  couleur?: 'slate' | 'emerald' | 'red';
}) {
  const fond = couleur === 'emerald' ? 'bg-emerald-50 border-emerald-100' : couleur === 'red' ? 'bg-red-50 border-red-100' : 'bg-white border-slate-200';
  const pastille = couleur === 'emerald' ? 'bg-emerald-600' : couleur === 'red' ? 'bg-red-600' : 'bg-[#006A8C]';
  const a = texte(auteur);
  const q = typeof quand === 'string' && quand ? formatDateTime(quand) : '';
  return (
    <li className='relative pl-10'>
      <span className={`absolute left-0 top-1 flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ${pastille}`}>{numero}</span>
      <div className={`rounded-2xl border p-4 ${fond}`}>
        <div className='mb-2 flex flex-wrap items-center gap-2'>
          <span className='material-symbols-outlined text-[18px] text-[#006A8C]'>{icone}</span>
          <h4 className='font-bold text-[#0F172A]'>{titre}</h4>
          {(a || q) && (
            <span className='ml-auto text-xs text-slate-500'>
              {a ? `par ${a}` : ''}
              {a && q ? ' · ' : ''}
              {q}
            </span>
          )}
        </div>
        {children}
      </div>
    </li>
  );
}

export default function EtapesExamen({ request, masquer = [] }: { request: Libre; masquer?: EtapeCle[] }) {
  const m: Libre = request.metadata ?? {};
  const p: Libre = request.prelevement ?? {};
  const clin: Libre = p.clinicalData ?? {};
  const spe: Libre | null = request.examenSpeculum ?? null;
  const tech: Libre | null = request.examenTechnique ?? null;
  const macro: Libre | null = (request as { examenMacroscopique?: Libre | null }).examenMacroscopique ?? null;
  const diag: Libre | null = request.diagnosticCytoponction ?? null;
  const conclusion = request.resultat?.conclusion ?? request.resultatConclusion;
  const details = request.resultat?.details ?? request.resultatDetails;
  const afficher = (k: EtapeCle) => !masquer.includes(k);

  const etapes: React.ReactNode[] = [];
  const ajouter = (k: EtapeCle, f: (n: number) => React.ReactNode) => {
    if (afficher(k)) etapes.push(f(etapes.length + 1));
  };

  ajouter('prescription', (n) => (
    <Etape key='prescription' numero={n} titre='Prescription' icone='assignment' auteur={m.nomMedecinPrescripteur ?? m.prescripteurNom} quand={request.createdAt}>
      <Champs
        items={[
          ['Service demandeur', m.serviceNom ?? m.sourceService],
          ['Urgence', libelleUrgence(m.urgence)],
          ['N° d\'ordre du prescripteur', estIdentifiant(m.numeroONM) ? null : m.numeroONM],
          ['Renseignements cliniques', m.renseignements],
          ['Alertes', m.alertes],
          ['Extemporané', request.isExtemporane ? 'Oui' : ''],
        ]}
      />
    </Etape>
  ));

  if (Object.keys(p).length) {
    ajouter('prelevement', (n) => (
      <Etape key='prelevement' numero={n} titre='Prélèvement' icone='colorize'>
        <Champs
          items={[
            ['Site', p.site],
            ['Description', p.description],
            ['Type de traitement', clin.treatmentType],
            ['Suspicion', clin.suspicion],
            ['Notes cliniques', clin.clinicalNotes],
          ]}
        />
      </Etape>
    ));
  }

  if (spe) {
    ajouter('speculum', (n) => (
      <Etape key='speculum' numero={n} titre='Examen au spéculum' icone='visibility' quand={spe.submittedAt ?? spe.dateExamen}>
        <Champs
          items={[
            ['Date de l\'examen', spe.dateExamen ? formatDateTime(spe.dateExamen) : ''],
            ['Prélèvement', spe.prelevementDetails],
            ['Fixation', spe.fixation],
            ['Observations cliniques', spe.observations],
            ['Préleveur', spe.preleveurSignature],
            ['Prescripteur', spe.prescripteurSignature],
          ]}
        />
      </Etape>
    ));
  }

  if (macro) {
    ajouter('macroscopique', (n) => (
      <Etape key='macroscopique' numero={n} titre='Examen macroscopique — compte rendu' icone='zoom_in' auteur={macro.validatedByName} quand={macro.validatedAt}>
        <Champs items={[['Compte rendu macroscopique', macro.compteRendu]]} />
      </Etape>
    ));
  }

  if (tech) {
    ajouter('technique', (n) => (
      <Etape key='technique' numero={n} titre='Examen technique — compte rendu' icone='science' auteur={tech.validatedByName} quand={tech.validatedAt}>
        <Champs items={[['Compte rendu technique', tech.compteRendu]]} />
      </Etape>
    ));
  }

  if (diag) {
    ajouter('diagnostic', (n) => (
      <Etape key='diagnostic' numero={n} titre='Diagnostic de cytoponction' icone='biotech' auteur={diag.validatedByName} quand={diag.validatedAt}>
        <Champs
          items={[
            ['Organe', diag.organe],
            ['Site prélevé', diag.sitePreleve],
            ['Fixation', diag.fixation],
          ]}
        />
      </Etape>
    ));
  }

  if (conclusion || details) {
    ajouter('resultat', (n) => (
      <Etape key='resultat' numero={n} titre="Résultat d'examen" icone='verified' couleur='emerald'>
        <Champs items={[['Conclusion', conclusion], ['Détails du résultat', details]]} />
      </Etape>
    ));
  }

  if (request.validatedAt || request.validatedByName) {
    ajouter('validation', (n) => (
      <Etape key='validation' numero={n} titre='Validation et signature' icone='verified_user' auteur={request.validatedByName} quand={request.validatedAt} couleur='emerald'>
        <Champs items={[['Signature', request.validatedBySignature ? 'Signature électronique apposée' : '']]} />
      </Etape>
    ));
  }

  if (request.motifAnnulation) {
    ajouter('annulation', (n) => (
      <Etape key='annulation' numero={n} titre='Annulation' icone='cancel' quand={request.updatedAt} couleur='red'>
        <Champs items={[['Motif', request.motifAnnulation]]} />
      </Etape>
    ));
  }

  if (!etapes.length) return null;
  return (
    <section className='mt-5'>
      <h3 className='mb-3 flex items-center gap-2 font-bold text-[#004A66]'>
        <span className='material-symbols-outlined'>timeline</span>
        Déroulé de l&apos;examen
      </h3>
      <ol className='space-y-3'>{etapes}</ol>
    </section>
  );
}
