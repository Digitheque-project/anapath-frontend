'use client';

// Archives d'anatomie pathologique (21/12/2026) : présentation commune à tous les
// services (components/archive/ArchiveModele) ; déroulé, relecture et PDF conservés.
import { alerteModale } from "../../../lib/boite-dialogue";
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import ArchiveModele, {
  LigneArchive, SectionArchive, infosPatientArchive, texteDe, type ElementArchive, type PatientArchive,
} from '@/components/archive/ArchiveModele';
import { useAuth } from '@/components/AuthProvider';
import EtapesExamen from '@/components/EtapesExamen';
import type { PatientInfo } from '@/components/PatientIdentitySection';
import { HistoriqueAnapath, peutRelireAnapath, type EntreeHistorique } from '@/components/RetoursAnapath';
import { API_BASE, getPatientForExamen } from '@/lib/api';
import { CLOSED_STATUSES, prescripteurLabel, statusLabel, typeExamenLabel } from '@/lib/statusLabels';
import { useMiseAJour } from '@/lib/tempsReel';

interface AnapathRequest {
  id: string;
  anapathId: string;
  patientId: string;
  typeExamen: string;
  statut: string;
  createdAt: string;
  updatedAt?: string;
  validatedAt: string | null;
  validatedByUserId: string | null;
  validatedByName?: string | null;
  resultat: { conclusion: string; details: string } | null;
  resultatConclusion?: string | null;
  metadata?: Record<string, unknown> | null;
  isExtemporane?: boolean;
  patientInfo?: PatientInfo | null;
  historique?: EntreeHistorique[] | null;
}

const FILTRES: [string, string][] = [['prescripteur', 'Prescripteur'], ['service', 'Service demandeur'], ['statut', 'Statut']];

function BoutonPdf({ request }: { request: AnapathRequest }) {
  const [enCours, setEnCours] = useState(false);
  const exporter = async () => {
    setEnCours(true);
    try {
      const patient = request.patientInfo?.nomComplet ? request.patientInfo : await getPatientForExamen(request.id);
      const { generatePDF } = await import('@/lib/generatePDF');
      await generatePDF(request, patient);
    } catch (error) {
      console.error('Erreur PDF:', error);
      alerteModale('Erreur lors de la génération du PDF');
    } finally {
      setEnCours(false);
    }
  };
  return (
    <button type="button" onClick={exporter} disabled={enCours} className="rounded-xl bg-[#006A8C] px-4 py-2 text-sm font-bold text-white hover:bg-[#005a76] disabled:opacity-50">
      {enCours ? 'Génération…' : 'Exporter PDF'}
    </button>
  );
}

export default function ArchivesPage() {
  const { user } = useAuth();
  const peutRelire = peutRelireAnapath(user);
  const [requests, setRequests] = useState<AnapathRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState('');

  const charger = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API_BASE}/anapath`);
      setRequests(Array.isArray(data) ? data : []);
      setErreur('');
    } catch (error) {
      console.error('Erreur:', error);
      setErreur('Impossible de charger les archives.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void charger(); }, [charger]);
  // Temps réel : rechargée sans écran de chargement à chaque changement.
  useMiseAJour(() => { void charger(); });

  // Examens terminés : validés, et annulés (avec leur motif) — 28/11/2026.
  const elements = useMemo<ElementArchive[]>(
    () => requests.filter((r) => CLOSED_STATUSES.includes(r.statut)).map((r) => {
      const info = r.patientInfo;
      const prescripteur = prescripteurLabel(r.metadata);
      const service = typeof r.metadata?.serviceNom === 'string' ? r.metadata.serviceNom : '';
      return {
        cle: r.id,
        patient: {
          id: r.patientId || `seul-${r.id}`,
          nom: info?.nom || info?.nomComplet?.trim() || (info?.prenom ? '' : 'Patient non identifié'),
          prenom: info?.nom || !info?.nomComplet ? info?.prenom : null,
          infos: infosPatientArchive(info),
          priseEnCharge: !!info?.priseEnChargeId,
        },
        date: r.validatedAt || r.createdAt,
        type: typeExamenLabel(r.typeExamen),
        resume: [r.resultat?.conclusion ?? r.resultatConclusion, prescripteur && `Prescrit par ${prescripteur}`].filter(Boolean).join(' · '),
        statut: r.statut === 'ANNULEE' ? { texte: 'Annulé', ton: 'refus' as const } : { texte: 'Validé', ton: 'ok' as const },
        criteres: { prescripteur, service, statut: r.statut === 'ANNULEE' ? 'Annulé' : 'Validé' },
        texte: texteDe(r),
        contenu: () => (
          <>
            {/* Tout le déroulé : prescription, prélèvement, spéculum, examen technique
                (compte rendu), diagnostic, résultat, validation, annulation. */}
            <EtapesExamen request={r} />
            <HistoriqueAnapath historique={r.historique} />
            <div className="flex flex-wrap justify-end gap-2 print:hidden">
              {peutRelire && r.statut !== 'ANNULEE' && (
                <Link href={`/worklist/${r.id}?relecture=1`} className="rounded-xl border border-violet-300 bg-white px-4 py-2 text-sm font-bold text-violet-800 hover:bg-violet-50">
                  Relecture
                </Link>
              )}
              <BoutonPdf request={r} />
            </div>
          </>
        ),
      };
    }),
    [requests, peutRelire],
  );

  // Examens du même patient pas encore terminés : rappelés sous son archive.
  const complement = (patient: PatientArchive): [string, () => React.ReactNode][] => {
    const enCours = requests.filter((r) => r.patientId === patient.id && !CLOSED_STATUSES.includes(r.statut));
    if (!enCours.length) return [];
    return [[`Examens en cours (${enCours.length})`, () => (
      <SectionArchive titre="Pas encore archivés">
        {enCours.map((r) => (
          <LigneArchive key={r.id} libelle={typeExamenLabel(r.typeExamen)}>
            {`${statusLabel(r.statut)} · demandé le ${new Date(r.createdAt).toLocaleDateString('fr-FR')}`}
          </LigneArchive>
        ))}
      </SectionArchive>
    )]];
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] w-full bg-[#F8F9FB] p-6 text-[#0F172A]">
      <h2 className="mb-6 text-2xl font-black tracking-tight text-[#004A66]">Examens archivés</h2>
      <ArchiveModele
        service="Anatomie pathologique"
        elements={elements}
        chargement={loading}
        erreur={erreur}
        exemples="Nom du patient, examen, compte rendu, conclusion, médecin…"
        filtres={FILTRES}
        complement={complement}
      />
    </div>
  );
}
