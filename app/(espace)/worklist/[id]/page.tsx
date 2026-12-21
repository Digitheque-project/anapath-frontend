'use client';

import { alerteModale } from "../../../../lib/boite-dialogue";
import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import PatientAvatar from '@/components/PatientAvatar';
import PrescriptionDetails from '@/components/PrescriptionDetails';
import ExamenSpeculumForm from '@/components/ExamenSpeculumForm';
import ExamenTechniqueForm from '@/components/ExamenTechniqueForm';
import DiagnosticCytoponctionForm from '@/components/DiagnosticCytoponctionForm';
import PatientHistoriqueButton, { type HistoriqueEntry } from '@/components/PatientHistoriqueButton';
import VoiceRecorder from '@/components/VoiceRecorder';
import { appendFinalSegment } from '@/lib/formatTranscript';
import { PatientInfo } from '@/components/PatientIdentitySection';
import { useAuth } from '@/components/AuthProvider';
import { useToast } from '@/components/ToastContext';
import axios from 'axios';
import { getPatientForExamen, marquerNotifLue, API_BASE } from '@/lib/api';
import { formatDateLong } from '@/lib/dateFormat';
import { statusColors, typeExamenLabel, prescripteurLabel } from '@/lib/statusLabels';
import { etapeLabel } from '@/lib/prochaineEtape';
import RetourAFaire from '@/components/RetourAFaire';
import { getUrgenceLevel } from '@/lib/urgencySort';
import { peutSaisirResultat, peutValiderResultat, isTechnicienUser, isPathologisteUser } from '@/lib/roles';
import { useMiseAJour } from '@/lib/tempsReel';
import {
  BoutonsRetourAnapath,
  HistoriqueAnapath,
  estMedecinAnapath,
  peutRelireAnapath,
  type EntreeHistorique,
} from '@/components/RetoursAnapath';

interface AnapathRequest {
  id: string;
  anapathId: string;
  patientId: string;
  typeExamen: string;
  statut: string;
  isExtemporane: boolean;
  prelevement: {
    site: string;
    description: string;
    clinicalData?: Record<string, unknown>;
  } | null;
  resultat?: { conclusion: string; details: string } | null;
  createdAt: string;
  episodeId?: string | null;
  metadata?: Record<string, unknown> | null;
  patientInfo?: PatientInfo | null;
  examenSpeculum?: Record<string, unknown> | null;
  examenTechnique?: Record<string, unknown> | null;
  examenMacroscopique?: Record<string, unknown> | null;
  historique?: EntreeHistorique[] | null;
  diagnosticCytoponction?: {
    sitePreleve?: string;
    organe?: string;
    fixation?: string;
    validatedByName?: string | null;
    validatedAt?: string | null;
  } | null;
}

/** Colle la transcription en direct au texte définitif, sans dédoubler les séparateurs. */
function withInterim(committed: string, interim: string): string {
  if (!interim) return committed;
  if (interim.startsWith('\n')) return committed + interim;
  return committed.trim() ? `${committed} ${interim}` : interim;
}

// Statuts où la saisie du résultat (et sa validation/signature) est possible :
// l'examen technique est validé et le pathologiste rend son compte rendu,
// ou résultat déjà saisi en attente de signature (anciens flux hérités).
const RESULT_PHASE_STATUSES = ['EN_ATTENTE_PATHOLOGUE', 'EN_ATTENTE_VALIDATION', 'CREEE', 'EN_ATTENTE'];

export default function WorklistDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const { user } = useAuth();
  const toast = useToast();
  // Saisie du résultat : secrétaire, pathologiste et technicien ; validation :
  // pathologiste et technicien (21/12/2026 — contrôlé aussi côté serveur).
  const canWrite = peutSaisirResultat(user);
  const canSign = peutValiderResultat(user);
  // Le spéculum reste réservé au technicien/histotechnicien.
  const isTechnicien = isTechnicienUser(user);
  // Un technicien n'a pas toujours de n° d'ordre : il signe avec son nom.
  const ordreFacultatif = isTechnicien;

  const [request, setRequest] = useState<AnapathRequest | null>(null);
  const [patient, setPatient] = useState<PatientInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [patientLoading, setPatientLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [showSpeculum, setShowSpeculum] = useState(false);
  const [showTech, setShowTech] = useState(false);
  const [showMacro, setShowMacro] = useState(false);
  // Relecture (archive → ?relecture=1) : nouvelle version du compte rendu.
  const [modeRelecture, setModeRelecture] = useState(false);
  const [relecture, setRelecture] = useState({ details: '', conclusion: '' });
  const [relectureEnCours, setRelectureEnCours] = useState(false);
  const estMedecin = estMedecinAnapath(user);
  const peutRelire = peutRelireAnapath(user);
  useEffect(() => {
    setModeRelecture(new URLSearchParams(window.location.search).get('relecture') === '1');
  }, []);
  const [showDiag, setShowDiag] = useState(false);
  // Détail de la prescription masqué par défaut ; le technicien/pathologiste
  // peut l'afficher si besoin en cliquant sur le bouton dédié.
  const [showPrescriptionDetails, setShowPrescriptionDetails] = useState(false);

  const [resultData, setResultData] = useState({ details: '', conclusion: '' });
  // Transcription vocale en direct : mots provisoires affichés en plus du texte définitif.
  const [interimDetails, setInterimDetails] = useState('');
  const [interimConclusion, setInterimConclusion] = useState('');
  const [noteInterim, setNoteInterim] = useState('');
  const [signature, setSignature] = useState({ signature: '', ordreProfessionnelNumber: '' });
  const [ippNumber, setIppNumber] = useState('');
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [noteText, setNoteText] = useState('');
  const [patientHistorique, setPatientHistorique] = useState<HistoriqueEntry[]>([]);

  // FCV/Pap test : l'examen au spéculum doit être soumis avant de pouvoir
  // saisir le résultat.
  const needsSpeculum = request?.typeExamen === 'FCV_PAP' && !request?.examenSpeculum;
  // Évite qu'un changement programmatique de resultData (repeuplement à la
  // sélection d'une nouvelle demande) ne déclenche une sauvegarde automatique.
  const skipAutosaveRef = useRef(true);

  const populateFields = (req: AnapathRequest) => {
    const details = req.resultat?.details ?? (req as any).resultatDetails ?? '';
    const conclusion = req.resultat?.conclusion ?? (req as any).resultatConclusion ?? '';
    setResultData({ details, conclusion });
  };

  // Temps réel : statut à jour (ex. validé par le pathologiste) sans recharger
  // la page ni écraser le résultat en cours de saisie.
  useMiseAJour((info) => {
    if (info.type !== 'examen' && info.type !== 'reconnexion') return;
    if (info.id && request?.id && info.id !== request.id) return;
    axios
      .get(`${API_BASE}/anapath/${id}`)
      .then((r) => setRequest((avant) => (avant ? { ...avant, ...r.data } : r.data)))
      .catch(() => {});
  });

  const loadExamen = async () => {
    try {
      const response = await axios.get(`${API_BASE}/anapath/${id}`);
      setRequest(response.data);
      populateFields(response.data);
      setRelecture({
        details: response.data?.resultat?.details ?? response.data?.resultatDetails ?? '',
        conclusion: response.data?.resultat?.conclusion ?? response.data?.resultatConclusion ?? '',
      });
    } catch (error) {
      console.error('Erreur:', error);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadExamen().finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    if (!request?.id) return;
    setPatientLoading(true);
    if (request.patientInfo?.nomComplet) {
      setPatient(request.patientInfo);
      setPatientLoading(false);
      return;
    }
    getPatientForExamen(request.id)
      .then((p) => setPatient(p))
      .catch(() => setPatient(null))
      .finally(() => setPatientLoading(false));
  }, [request?.id, request?.patientInfo]);

  // Historique complet du patient (tous statuts) côté serveur.
  useEffect(() => {
    if (!request?.patientId) {
      setPatientHistorique([]);
      return;
    }
    axios.get(`${API_BASE}/anapath`, { params: { patientId: request.patientId } })
      .then((res) => setPatientHistorique(
        (res.data as AnapathRequest[]).filter((r) => r.id !== request.id),
      ))
      .catch(() => setPatientHistorique([]));
  }, [request?.patientId, request?.id]);

  // Signature automatique : le nom d'utilisateur + le n° d'ordre professionnel
  // fournis par le service des utilisateurs. Plus rien à saisir à la validation.
  useEffect(() => {
    if (user?.name) {
      setSignature((prev) => ({ ...prev, signature: user.name.trim() }));
    }
  }, [user?.name]);

  useEffect(() => {
    let active = true;
    fetch(`${API_BASE}/anapath/profile`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        if (typeof d?.ordreProfessionnel === 'string') {
          setSignature((prev) => ({
            ...prev,
            ordreProfessionnelNumber: d.ordreProfessionnel,
          }));
        }
        if (typeof d?.ordre === 'string') {
          setIppNumber(d.ordre);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.name]);

  // Une nouvelle demande vient d'être chargée : ne pas déclencher l'autosave
  // sur les valeurs qu'on vient de repeupler nous-mêmes.
  useEffect(() => {
    skipAutosaveRef.current = true;
    setInterimDetails('');
    setInterimConclusion('');
  }, [request?.id]);

  // La note (brouillon) est un scratch-pad local à l'appareil, propre à
  // chaque demande — pas la donnée officielle, juste de quoi préparer le
  // résultat avant de le saisir (ou l'y importer).
  useEffect(() => {
    if (!request?.id) {
      setNoteText('');
      return;
    }
    setNoteText(localStorage.getItem(`anapath_note_${request.id}`) ?? '');
  }, [request?.id]);

  const updateNoteText = (text: string) => {
    setNoteText(text);
    if (request) localStorage.setItem(`anapath_note_${request.id}`, text);
  };


  const handleImportNoteToResultat = () => {
    setResultData((prev) => ({
      ...prev,
      details: prev.details.trim() ? `${prev.details}\n\n${noteText}` : noteText,
    }));
  };

  // Sauvegarde automatique du résultat et de la conclusion, avec un léger
  // délai après la dernière frappe — pour ne rien perdre en cas de coupure.
  useEffect(() => {
    if (!request) return;
    if (skipAutosaveRef.current) {
      skipAutosaveRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      autoSaveResult();
    }, 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultData.details, resultData.conclusion]);

  const autoSaveResult = async () => {
    if (!request) return;

    try {
      setAutoSaveState('saving');
      // Route dédiée (anapath:observation:write) : ne touche qu'au résultat/
      // conclusion, pas au statut de validation finale ni au prélèvement —
      // accessible à la Secrétaire pour la transcription en direct.
      await axios.patch(`${API_BASE}/anapath/${request.id}/resultat`, {
        resultatDetails: resultData.details,
        resultatConclusion: resultData.conclusion,
      });
      setAutoSaveState('saved');
    } catch (error) {
      console.error('Erreur auto-save:', error);
      setAutoSaveState('error');
    }
  };

  const handleSaveResult = async () => {
    if (!request) return;

    const prelevementData = {
      site: request.prelevement?.site || '',
      description: request.prelevement?.description || '',
      // Renseignés par le service Prescription, non modifiables depuis la
      // saisie du résultat : on les renvoie tels quels pour ne pas les écraser
      // (le PATCH remplace tout l'objet prelevement).
      clinicalData: request.prelevement?.clinicalData || {},
    };

    try {
      setUpdating(true);
      await axios.patch(`${API_BASE}/anapath/${request.id}`, {
        resultatDetails: resultData.details,
        resultatConclusion: resultData.conclusion,
        statut: 'EN_ATTENTE_VALIDATION',
        prelevement: prelevementData,
      });

      await marquerNotifLue(request.id);

      await loadExamen();
      toast.success('Enregistré avec succès');
    } catch (error) {
      console.error('Erreur:', error);
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setUpdating(false);
    }
  };

  const handleValidate = async () => {
    if (!request) return;

    if (!resultData.details.trim() || !resultData.conclusion.trim()) {
      alerteModale('Veuillez saisir le résultat et la conclusion.');
      return;
    }
    if (!signature.signature.trim() || (!ordreFacultatif && !signature.ordreProfessionnelNumber.trim())) {
      alerteModale("Votre nom ou votre n° d'ordre professionnel manque dans votre compte utilisateur : à faire renseigner par l'administrateur.");
      return;
    }

    if (request.statut !== 'EN_ATTENTE_VALIDATION') {
      await handleSaveResult();
      await loadExamen();
    }

    try {
      setUpdating(true);
      const numeroOrdre = signature.ordreProfessionnelNumber;
      const hashInput = `${request.anapathId}-${signature.signature}-${numeroOrdre}`;
      const hashBuffer = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(hashInput),
      );
      const hash = Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      await axios.patch(`${API_BASE}/anapath/${request.id}`, {
        resultatDetails: resultData.details,
        resultatConclusion: resultData.conclusion,
        signature: signature.signature,
        numeroOrdre,
        hash,
        statut: 'VALIDE',
      });

      await marquerNotifLue(request.id);

      toast.success('Validé avec succès');
      // Retour au fil de travail pour enchaîner avec le patient suivant (28/11/2026).
      router.push('/worklist');
    } catch (error) {
      console.error('Erreur:', error);
      toast.error('Erreur lors de la validation');
    } finally {
      setUpdating(false);
    }
  };

  const handleExportPDF = async () => {
    if (!request) {
      alerteModale('Aucun examen sélectionné.');
      return;
    }

    try {
      const { generatePDF } = await import('@/lib/generatePDF');
      await generatePDF(
        {
          ...request,
          ippNumber,
          resultatDetails: resultData.details,
          resultatConclusion: resultData.conclusion,
          resultat: {
            details: resultData.details,
            conclusion: resultData.conclusion,
          },
          validatedBySignature: signature.signature,
          validatedByUserId: signature.ordreProfessionnelNumber,
        },
        patient,
      );
    } catch (e) {
      console.error('Erreur PDF:', e);
      alerteModale('Erreur lors de la génération du PDF');
    }
  };

  const isFormValid = () => {
    return (
      resultData.details.trim() !== '' &&
      resultData.conclusion.trim() !== '' &&
      signature.signature.trim() !== '' &&
      (ordreFacultatif || signature.ordreProfessionnelNumber.trim() !== '')
    );
  };

  if (loading) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] bg-transparent">
        <main className="flex-1 flex items-center justify-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#006A8C]"></div>
        </main>
      </div>
    );
  }

  if (!request) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] bg-transparent">
        <main className="flex-1 flex items-center justify-center">
          <p className="text-slate-500">Demande non trouvée</p>
        </main>
      </div>
    );
  }

  // Le bouton de saisie est visible tant que l'examen n'est pas validé (Terminé)
  const isWorkflowVisible = request.statut !== 'VALIDE' && request.statut !== 'ARCHIVE';
  // Cytoponction : diagnostic anticipé (site prélevé, organe, fixation) avant
  // l'examen technique — réservé au pathologiste.
  const isDiagnosticPhase =
    request?.typeExamen === 'CYT0PONCTION' && request.statut === 'EN_ATTENTE_DIAGNOSTIC';
  // Phase où le pathologiste rend son compte rendu (résultat + validation).
  const isResultPhase = RESULT_PHASE_STATUSES.includes(request.statut);
  // Phase « examen technique » (fil technicien / onglet Examen technique du
  // pathologiste) : EN_COURS ; en EN_ATTENTE_PATHOLOGUE, seul le pathologiste
  // continue (vrai examen).
  const isTechnicalPhase = request.statut === 'EN_COURS';
  const isFcvPap = request?.typeExamen === 'FCV_PAP';
  const speculumDone = Boolean(request?.examenSpeculum);
  const macroDone = Boolean(request?.examenMacroscopique);
  const relectureVisible = modeRelecture && !isWorkflowVisible && peutRelire;

  const enregistrerRelecture = async () => {
    if (!request) return;
    if (!relecture.details.trim() && !relecture.conclusion.trim()) return;
    setRelectureEnCours(true);
    try {
      await axios.post(`${API_BASE}/anapath/${request.id}/relecture`, {
        resultatDetails: relecture.details.trim(),
        resultatConclusion: relecture.conclusion.trim(),
      });
      toast.success('Nouvelle version du compte rendu enregistrée');
      router.push(`/archives/${request.id}`);
    } catch (e) {
      const m = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
      toast.error(typeof m === 'string' && m ? m : "La relecture n'a pas pu être enregistrée");
    } finally {
      setRelectureEnCours(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-4rem)] bg-transparent text-[#0F172A]">

      <main className="flex-1 min-h-[calc(100vh-4rem)] flex flex-col w-full">
        <header className="sticky top-16 z-30 bg-white/80 backdrop-blur-xl flex justify-between items-center px-6 py-3 shadow-sm">
          <div className="flex items-center gap-4">
            <Link href="/worklist" className="flex items-center gap-2 text-primary text-sm hover:underline">
              <span className="material-symbols-outlined text-base">arrow_back</span>
              Retour
            </Link>
            <h2 className="text-lg font-black text-[#004A66]">Détail de la prescription</h2>
            <span className={`px-3 py-1 rounded-full text-xs font-bold ${statusColors[request.statut] || 'bg-gray-100 text-gray-700'}`}>
              {etapeLabel(request)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <PatientAvatar nom={patient?.nom} prenom={patient?.prenom} />
          </div>
        </header>

        <div className="flex-1 p-6 w-full max-w-5xl mx-auto">
          {/* Toujours visible pendant la saisie : qui est le patient, quel examen. */}
          {(() => {
            const urgence = getUrgenceLevel(request as never);
            const nomPatient =
              patient?.nomComplet?.trim() ||
              [patient?.nom, patient?.prenom].filter(Boolean).join(' ').trim() ||
              (patientLoading ? 'Chargement…' : 'Patient non identifié');
            const infos: [string, string][] = [
              ['Âge', patient?.age != null ? `${patient.age} ans` : '—'],
              ['Sexe', patient?.sexe || '—'],
              ['Service demandeur', String(request.metadata?.serviceNom ?? '—')],
              ['Prescripteur', prescripteurLabel(request.metadata) || '—'],
              ['Reçue le', formatDateLong(request.createdAt)],
              ['N° examen', String(request.anapathId ?? '—')],
            ];
            return (
              <section className="mb-5 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <PatientAvatar nom={patient?.nom} prenom={patient?.prenom} />
                  <div className="min-w-0">
                    <p className="truncate text-lg font-extrabold text-[#0F172A]">{nomPatient}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#006A8C]/10 px-2.5 py-0.5 text-xs font-bold text-[#006A8C]">
                        {typeExamenLabel(request.typeExamen)}
                      </span>
                      {urgence !== 'NORMALE' && (
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${urgence === 'STAT' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                          {urgence === 'STAT' ? 'Très urgent' : 'Urgent'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                  {infos.map(([label, valeur]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
                      <dd className="truncate font-medium text-[#0F172A]" title={valeur}>{valeur}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })()}
          <div className="mb-6">
            <button
              type="button"
              onClick={() => setShowPrescriptionDetails((v) => !v)}
              aria-pressed={showPrescriptionDetails}
              className={`flex items-center gap-2.5 px-4 py-2 rounded-full border font-bold text-xs shadow-sm transition-all mb-4 ${
                showPrescriptionDetails
                  ? 'bg-[#006A8C] text-white border-[#006A8C] hover:opacity-90'
                  : 'bg-white text-[#006A8C] border-[#006A8C]/50 hover:bg-[#006A8C]/5'
              }`}
            >
              <span className="material-symbols-outlined text-base">
                {showPrescriptionDetails ? 'visibility_off' : 'visibility'}
              </span>
              {showPrescriptionDetails ? 'Masquer le détail de prescription' : 'Afficher le détail de prescription'}
              <span
                className={`ml-1 w-2 h-2 rounded-full transition-colors ${
                  showPrescriptionDetails ? 'bg-white/80' : 'bg-[#006A8C]'
                }`}
              />
            </button>
            {showPrescriptionDetails && (
              <PrescriptionDetails
                request={request}
                patient={patient}
                patientLoading={patientLoading}
                historiqueButton={<PatientHistoriqueButton entries={patientHistorique} />}
              />
            )}
          </div>

          <RetourAFaire demande={request} />
          <HistoriqueAnapath historique={request.historique} />

          {relectureVisible && (
            <section className="mb-6 space-y-4 rounded-2xl border border-violet-200 bg-white p-4 shadow-sm">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-violet-900">
                <span className="material-symbols-outlined text-sm">rate_review</span>
                Relecture — nouvelle version du compte rendu
              </p>
              <p className="rounded-lg bg-violet-50 p-2.5 text-xs text-violet-900">
                Le compte rendu validé n&apos;est ni modifié ni effacé : il reste dans le parcours de l&apos;examen. Ce que
                vous écrivez ici devient une deuxième version.
              </p>
              {String(request.examenMacroscopique?.compteRendu ?? '').trim() && (
                <div className="rounded-lg bg-amber-50 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-amber-800">Examen macroscopique</p>
                  <p className="whitespace-pre-wrap text-sm text-slate-700">{String(request.examenMacroscopique?.compteRendu)}</p>
                </div>
              )}
              {String(request.examenTechnique?.compteRendu ?? '').trim() && (
                <div className="rounded-lg bg-blue-50 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-blue-800">Examen technique</p>
                  <p className="whitespace-pre-wrap text-sm text-slate-700">{String(request.examenTechnique?.compteRendu)}</p>
                </div>
              )}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">Résultat</p>
                  <VoiceRecorder
                    hideTextArea
                    statusIdleText="Dicter"
                    onTranscriptChange={() => {}}
                    onRestart={() => setRelecture((r) => ({ ...r, details: '' }))}
                    onFinalTranscript={(text, meta) =>
                      setRelecture((r) => ({ ...r, details: appendFinalSegment(r.details, text, meta?.startsAfterPause ?? false) }))
                    }
                  />
                </div>
                <textarea
                  value={relecture.details}
                  onChange={(e) => setRelecture({ ...relecture, details: e.target.value })}
                  rows={10}
                  className="w-full rounded-lg border border-outline-variant bg-surface-container-low p-2 text-sm outline-none focus:ring-2 focus:ring-[#006A8C]/20"
                />
              </div>
              <div>
                <p className="mb-1 text-xs font-bold uppercase tracking-wider text-on-surface-variant">Conclusion</p>
                <textarea
                  value={relecture.conclusion}
                  onChange={(e) => setRelecture({ ...relecture, conclusion: e.target.value })}
                  rows={4}
                  className="w-full rounded-lg border border-outline-variant bg-surface-container-low p-2 text-sm outline-none focus:ring-2 focus:ring-[#006A8C]/20"
                />
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 border-t border-outline-variant pt-4">
                {estMedecin && <BoutonsRetourAnapath requestId={request.id} onFait={() => router.push('/worklist')} />}
                <button
                  type="button"
                  onClick={enregistrerRelecture}
                  disabled={relectureEnCours || (!relecture.details.trim() && !relecture.conclusion.trim())}
                  className="flex items-center gap-2 rounded-full bg-violet-700 px-5 h-10 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500"
                >
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  {relectureEnCours ? 'Enregistrement…' : 'Enregistrer la nouvelle version'}
                </button>
              </div>
            </section>
          )}

          {isWorkflowVisible && (
            <>
              {request?.diagnosticCytoponction && (
                <section className="bg-cyan-50 border border-cyan-200 rounded-2xl p-4 mb-6">
                  <p className="text-xs font-bold text-cyan-900 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm">biotech</span>
                    Diagnostic cytoponction (pathologiste)
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <p className="text-[11px] text-cyan-800/70 font-semibold uppercase tracking-wider">Site prélevé</p>
                      <p className="text-sm text-slate-700 mt-0.5 whitespace-pre-wrap">{request.diagnosticCytoponction.sitePreleve || '—'}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-cyan-800/70 font-semibold uppercase tracking-wider">Organe concerné</p>
                      <p className="text-sm text-slate-700 mt-0.5 whitespace-pre-wrap">{request.diagnosticCytoponction.organe || '—'}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-cyan-800/70 font-semibold uppercase tracking-wider">Fixation</p>
                      <p className="text-sm text-slate-700 mt-0.5 whitespace-pre-wrap">{request.diagnosticCytoponction.fixation || '—'}</p>
                    </div>
                  </div>
                  {request.diagnosticCytoponction.validatedByName && (
                    <p className="text-[11px] text-cyan-800/70 mt-3">
                      Validé par {request.diagnosticCytoponction.validatedByName}
                      {request.diagnosticCytoponction.validatedAt
                        ? ` le ${new Date(request.diagnosticCytoponction.validatedAt).toLocaleDateString('fr-FR')} à ${new Date(request.diagnosticCytoponction.validatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                        : ''}
                    </p>
                  )}
                </section>
              )}

              {isDiagnosticPhase ? (
                <div className="flex flex-col items-center gap-2 mt-8">
                  {isPathologisteUser(user) ? (
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      {/* Recoupe / reprélèvement aussi à l'étape du diagnostic (20/12/2026). */}
                      <BoutonsRetourAnapath requestId={request.id} onFait={() => router.push('/worklist')} />
                      <button
                        onClick={() => setShowDiag(true)}
                        className="px-8 py-3 bg-[#006A8C] text-white font-bold rounded-xl shadow-sm hover:bg-[#005a76] transition-colors flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined">biotech</span>
                        Remplir le diagnostic
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      En attente du diagnostic (réservé au pathologiste)
                    </p>
                  )}
                </div>
              ) : isResultPhase ? (
                needsSpeculum ? (
                  <section className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center">
                    <span className="material-symbols-outlined text-4xl text-amber-600">clinical_notes</span>
                    <p className="font-bold text-amber-800 mt-2">Examen au spéculum requis</p>
                    <p className="text-sm text-amber-700 mt-1">
                      Pour un FCV / Pap test, l&apos;examen au spéculum doit être soumis avant de pouvoir saisir le résultat.
                    </p>
                    {isTechnicien ? (
                      <button
                        type="button"
                        onClick={() => setShowSpeculum(true)}
                        className="mt-4 px-6 py-2.5 bg-amber-600 text-white rounded-full font-semibold text-sm hover:opacity-90 inline-flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined text-base">clinical_notes</span>
                        Remplir l&apos;examen spéculum
                      </button>
                    ) : (
                      <p className="mt-4 text-xs text-amber-700 flex items-center justify-center gap-1.5">
                        <span className="material-symbols-outlined text-sm">lock</span>
                        Cette étape est réservée au technicien / histotechnicien.
                      </p>
                    )}
                  </section>
                ) : canWrite ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      {request?.typeExamen === 'FCV_PAP' && request?.examenSpeculum && (
                        <span
                          title="L'examen au spéculum a déjà été soumis pour cette demande"
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold"
                        >
                          <span className="material-symbols-outlined text-base">check_circle</span>
                          Examen spéculum
                        </span>
                      )}
                    </div>

                    {/* Prise de note au-dessus du résultat, agrandie (demande du CHU, 19/12/2026). */}
                    <section className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <p className="text-xs font-bold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-sm">edit_note</span>
                          Prise de note (brouillon)
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <VoiceRecorder
                            hideTextArea
                            statusIdleText="Dicter votre brouillon"
                            onTranscriptChange={(data) => setNoteInterim(data.interim ?? '')}
                            onRestart={() => {
                              updateNoteText('');
                              setNoteInterim('');
                            }}
                            onFinalTranscript={(text, meta) => {
                              setNoteText((prev) => {
                                const next = appendFinalSegment(prev, text, meta?.startsAfterPause ?? false);
                                if (request) localStorage.setItem(`anapath_note_${request.id}`, next);
                                return next;
                              });
                            }}
                          />
                          {noteText.trim() && canWrite && (
                            <button
                              type="button"
                              onClick={handleImportNoteToResultat}
                              title="Copier le contenu de la note dans le champ Résultat"
                              className="group inline-flex items-center gap-1.5 pl-2.5 pr-3 py-1.5 rounded-full border border-primary/30 bg-white text-primary text-xs font-semibold shadow-sm hover:bg-primary hover:text-white hover:border-primary transition-all duration-150"
                            >
                              <span className="material-symbols-outlined text-base transition-transform group-hover:translate-y-0.5">content_paste_go</span>
                              Importer la note
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        value={withInterim(noteText, noteInterim)}
                        onChange={(e) => {
                          updateNoteText(e.target.value);
                          setNoteInterim('');
                        }}
                        rows={10}
                        placeholder="Écrivez ou dictez votre brouillon ici..."
                        className="w-full p-3 border rounded-lg bg-white border-amber-200 focus:border-primary focus:ring-2 focus:ring-[#006A8C]/20 outline-none transition-all font-medium text-on-surface resize-y"
                      />
                      <p className="flex items-center gap-1 text-[11px] text-slate-500 mt-1.5">
                        <span className="material-symbols-outlined text-xs">cloud_done</span>
                        Enregistré automatiquement sur cet appareil
                      </p>
                    </section>

                    {String(request?.examenMacroscopique?.compteRendu ?? '').trim() && (
                      <section className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                        <p className="text-xs font-bold text-amber-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-sm">zoom_in</span>
                          Compte rendu de l&apos;examen macroscopique
                        </p>
                        <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {String(request.examenMacroscopique?.compteRendu ?? '')}
                        </p>
                      </section>
                    )}

                    {String(request?.examenTechnique?.compteRendu ?? '').trim() && (
                      <section className="bg-blue-50 border border-blue-200 rounded-2xl p-4">
                        <p className="text-xs font-bold text-blue-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-sm">science</span>
                          Compte rendu de l'examen technique
                        </p>
                        <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {String(request.examenTechnique?.compteRendu ?? '')}
                        </p>
                      </section>
                    )}

                    <section className="bg-white border border-[#F1F5F9] rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] p-4">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">RÉSULTAT : <span className="text-red-500">*</span></p>
                        {canWrite && (
                          <VoiceRecorder
                            hideTextArea
                            statusIdleText="Dicter (transcription vocale)"
                            onTranscriptChange={(data) => setInterimDetails(data.interim ?? '')}
                            onRestart={() => {
                              setResultData((prev) => ({ ...prev, details: '' }));
                              setInterimDetails('');
                            }}
                            onFinalTranscript={(text, meta) =>
                              setResultData((prev) => ({
                                ...prev,
                                details: appendFinalSegment(prev.details, text, meta?.startsAfterPause ?? false),
                              }))
                            }
                          />
                        )}
                      </div>
                      <textarea
                        value={withInterim(resultData.details, interimDetails)}
                        onChange={(e) => {
                          setResultData({ ...resultData, details: e.target.value });
                          setInterimDetails('');
                        }}
                        className={`w-full p-2 border rounded-lg bg-surface-container-low border-outline-variant focus:border-primary focus:ring-2 focus:ring-[#006A8C]/20 outline-none transition-all font-medium text-on-surface ${!canWrite ? 'opacity-50 cursor-not-allowed' : ''}`}
                        placeholder="Saisir les résultats de l'examen ici..."
                        rows={12}
                        required
                        disabled={!canWrite}
                      />
                    </section>

                    <section className="bg-white border border-[#F1F5F9] rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] p-4">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">CONCLUSION : <span className="text-red-500">*</span></p>
                        {canWrite && (
                          <VoiceRecorder
                            hideTextArea
                            statusIdleText="Dicter (transcription vocale)"
                            onTranscriptChange={(data) => setInterimConclusion(data.interim ?? '')}
                            onRestart={() => {
                              setResultData((prev) => ({ ...prev, conclusion: '' }));
                              setInterimConclusion('');
                            }}
                            onFinalTranscript={(text, meta) =>
                              setResultData((prev) => ({
                                ...prev,
                                conclusion: appendFinalSegment(prev.conclusion, text, meta?.startsAfterPause ?? false),
                              }))
                            }
                          />
                        )}
                      </div>
                      <textarea
                        value={withInterim(resultData.conclusion, interimConclusion)}
                        onChange={(e) => {
                          setResultData({ ...resultData, conclusion: e.target.value });
                          setInterimConclusion('');
                        }}
                        className={`w-full p-2 border rounded-lg bg-surface-container-low border-outline-variant focus:border-primary focus:ring-2 focus:ring-[#006A8C]/20 outline-none transition-all font-medium text-on-surface ${!canWrite ? 'opacity-50 cursor-not-allowed' : ''}`}
                        placeholder="Saisir la conclusion ici..."
                        rows={4}
                        required
                        disabled={!canWrite}
                      />
                    </section>

                    <p className="flex items-center justify-center gap-1.5 text-xs text-slate-400">
                      {autoSaveState === 'saving' && (
                        <>
                          <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
                          Enregistrement automatique...
                        </>
                      )}
                      {autoSaveState === 'saved' && (
                        <>
                          <span className="material-symbols-outlined text-sm text-green-600">cloud_done</span>
                          Enregistré automatiquement
                        </>
                      )}
                      {autoSaveState === 'error' && (
                        <>
                          <span className="material-symbols-outlined text-sm text-red-500">cloud_off</span>
                          Échec de l&apos;enregistrement automatique
                        </>
                      )}
                      {autoSaveState === 'idle' && (
                        <>
                          <span className="material-symbols-outlined text-sm">cloud</span>
                          Vos saisies sont enregistrées automatiquement
                        </>
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 mt-8">
                    <p className="text-xs text-slate-400">Consultation en lecture seule</p>
                  </div>
                )
              ) : isTechnicalPhase ? (
                <div className="flex flex-col items-center gap-2 mt-8">
                  {isFcvPap && !speculumDone ? (
                    isTechnicien ? (
                      <button
                        onClick={() => setShowSpeculum(true)}
                        className="px-8 py-3 bg-[#006A8C] text-white font-bold rounded-xl shadow-sm hover:bg-[#005a76] transition-colors flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined">visibility</span>
                        Examen au spéculum (préalable)
                      </button>
                    ) : (
                      <p className="text-xs text-slate-400 italic">
                        En attente de l'examen au spéculum (réservé au technicien)
                      </p>
                    )
                  ) : !macroDone ? (
                    <button
                      onClick={() => setShowMacro(true)}
                      className="px-8 py-3 bg-amber-600 text-white font-bold rounded-xl shadow-sm hover:bg-amber-700 transition-colors flex items-center gap-2"
                    >
                      <span className="material-symbols-outlined">zoom_in</span>
                      Examen macroscopique
                    </button>
                  ) : (
                    <button
                      onClick={() => setShowTech(true)}
                      className="px-8 py-3 bg-[#004A66] text-white font-bold rounded-xl shadow-sm hover:bg-[#003847] transition-colors flex items-center gap-2"
                    >
                      <span className="material-symbols-outlined">science</span>
                      Examen technique
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 mt-8">
                  <p className="text-xs text-slate-400">Consultation en lecture seule</p>
                </div>
              )}
            </>
          )}

          {isWorkflowVisible && isResultPhase && !needsSpeculum && canWrite && (
            <>
              {canSign && (
                <section className="bg-white border border-[#F1F5F9] rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] p-4 md:p-6 mt-4">
                  <div className="text-center">
                    <p className="text-xs text-on-surface-variant mb-4">
                      Fait à Fianarantsoa, le {formatDateLong(new Date())}
                    </p>

                    <div className="mt-6 border-t border-outline-variant pt-4">
                      <p className="text-sm font-bold text-on-surface-variant flex items-center justify-center gap-2">
                        <span className="material-symbols-outlined text-primary">verified</span>
                        Signature numérique
                      </p>

                      <div className="mt-4 w-full max-w-sm mx-auto space-y-3">
                        <div>
                          <label className="text-xs font-bold text-slate-400 uppercase">Signature électronique <span className="text-red-500">*</span></label>
                          <input
                            type="text"
                            value={signature.signature}
                            readOnly
                            className="w-full mt-1 p-2 bg-[#e8eaf0] border border-outline-variant/30 rounded-lg text-sm cursor-not-allowed"
                            placeholder="Signature électronique"
                            title="Générée automatiquement à partir de votre nom d'utilisateur"
                            required
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-400 uppercase">N° Ordre professionnel {!ordreFacultatif && <span className="text-red-500">*</span>}</label>
                          <input
                            type="text"
                            value={signature.ordreProfessionnelNumber}
                            readOnly
                            className="w-full mt-1 p-2 bg-[#e8eaf0] border border-outline-variant/30 rounded-lg text-sm cursor-not-allowed"
                            placeholder={signature.ordreProfessionnelNumber ? '' : 'Géré par le service des utilisateurs'}
                            title="Provient de votre compte (service utilisateurs)"
                            required
                          />
                        </div>
                        <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
                          <span className="material-symbols-outlined text-xs">auto_awesome</span>
                          Signature automatique — modifiable dans « Mon profil »
                        </p>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              <div className="flex flex-wrap gap-3 items-center justify-center pt-6 pb-4 border-t border-outline-variant mt-4">
                <button
                  onClick={handleExportPDF}
                  className="flex items-center gap-2 px-4 py-2 bg-[#006A8C] text-white rounded-xl hover:bg-[#005a76] transition-colors font-bold"
                >
                  Exporter PDF
                </button>
                {estMedecin && ['EN_ATTENTE_PATHOLOGUE', 'EN_ATTENTE_VALIDATION'].includes(request.statut) && (
                  <BoutonsRetourAnapath requestId={request.id} onFait={() => router.push('/worklist')} />
                )}
                {canSign && (
                  <button
                    onClick={handleValidate}
                    disabled={!isFormValid() || updating}
                    className={`flex items-center gap-2 px-5 h-10 rounded-full font-bold uppercase tracking-wider shadow-sm transition-all ${
                      isFormValid() && !updating
                        ? 'bg-green-700 text-white hover:opacity-90'
                        : 'bg-gray-300 text-gray-500 cursor-not-allowed'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">check_circle</span>
                    Valider le résultat
                  </button>
                )}
              </div>
              {/* Étape suivante, en clair : qui agit, et ce qui manque pour valider. */}
              {request.statut !== 'VALIDE' && (() => {
                if (!canSign) {
                  return (
                    <p className="mx-auto mb-4 max-w-2xl rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-center text-sm text-blue-900">
                      Résultat enregistré automatiquement. <strong>Étape suivante : le pathologiste ou le technicien</strong> ouvre
                      cette demande dans son <strong>Fil de travail</strong>, vérifie le résultat et la conclusion, puis
                      clique « Valider le résultat ». Il en est prévenu par une notification.
                    </p>
                  );
                }
                const manque = [
                  !resultData.details.trim() && 'le résultat',
                  !resultData.conclusion.trim() && 'la conclusion',
                  !signature.signature.trim() && 'votre nom (compte utilisateur)',
                  !ordreFacultatif && !signature.ordreProfessionnelNumber.trim() &&
                    "votre n° d'ordre professionnel (à renseigner dans votre compte par l'administrateur)",
                ].filter(Boolean);
                return manque.length > 0 ? (
                  <p className="mx-auto mb-4 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm text-amber-900">
                    Pour valider, il manque : {manque.join(', ')}.
                  </p>
                ) : null;
              })()}
            </>
          )}
        </div>
      </main>


      {showSpeculum && request && isTechnicien && (
        <ExamenSpeculumForm
          requestId={request.id}
          anapathId={request.anapathId}
          patientName={patient?.nomComplet || patient?.nom || request.patientId}
          initialData={request.examenSpeculum}
          prescripteurNom={((request.metadata?.prescripteurNom as string | undefined) || (request.metadata?.nomMedecinPrescripteur as string | undefined)) ?? null}
          onClose={() => setShowSpeculum(false)}
          onSaved={async () => {
            setShowSpeculum(false);
            await loadExamen();
          }}
        />
      )}

      {showTech && request && (
        <ExamenTechniqueForm
          requestId={request.id}
          anapathId={request.anapathId}
          patientName={patient?.nomComplet || patient?.nom || request.patientId}
          retour={<RetourAFaire demande={request} />}
          initialData={request.examenTechnique}
          examenSpeculum={request.examenSpeculum}
          diagnosticCytoponction={request.diagnosticCytoponction}
          examenMacroscopique={request.examenMacroscopique}
          onClose={() => setShowTech(false)}
          onSaved={async () => {
            setShowTech(false);
            await loadExamen();
          }}
        />
      )}

      {showMacro && request && (
        <ExamenTechniqueForm
          etape="macroscopique"
          requestId={request.id}
          anapathId={request.anapathId}
          patientName={patient?.nomComplet || patient?.nom || request.patientId}
          retour={<RetourAFaire demande={request} />}
          initialData={request.examenMacroscopique}
          examenSpeculum={request.examenSpeculum}
          diagnosticCytoponction={request.diagnosticCytoponction}
          onClose={() => setShowMacro(false)}
          onSaved={async () => {
            setShowMacro(false);
            await loadExamen();
          }}
        />
      )}

      {showDiag && request && (
        <DiagnosticCytoponctionForm
          requestId={request.id}
          anapathId={request.anapathId}
          patientName={patient?.nomComplet || patient?.nom || request.patientId}
          initialData={request.diagnosticCytoponction}
          onClose={() => setShowDiag(false)}
          onSaved={async () => {
            setShowDiag(false);
            await loadExamen();
          }}
        />
      )}
    </div>
  );
}
