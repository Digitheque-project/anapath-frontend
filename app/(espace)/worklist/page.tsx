'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import UrgenceStatsCards from '@/components/UrgenceStatsCards';
import LocalSearchBox from '@/components/LocalSearchBox';
import FilterButton from '@/components/FilterButton';
import PrescriptionDetails from '@/components/PrescriptionDetails';
import PatientHistoriqueButton from '@/components/PatientHistoriqueButton';
import ExamenSpeculumForm from '@/components/ExamenSpeculumForm';
import ExamenTechniqueForm from '@/components/ExamenTechniqueForm';
import DiagnosticCytoponctionForm from '@/components/DiagnosticCytoponctionForm';
import { PatientInfo } from '@/components/PatientIdentitySection';
import { useSearch } from '@/components/SearchContext';
import { useAuth } from '@/components/AuthProvider';
import axios from 'axios';
import { API_BASE, getPatientForExamen } from '@/lib/api';
import { matchesAnapathSearch } from '@/lib/searchAnapath';
import { sortByUrgencyThenArrival, getUrgenceLevel, type UrgenceLevel } from '@/lib/urgencySort';
import { formatDateTime, formatRelativeTime } from '@/lib/dateFormat';
import { statusLabel, statusColors, typeExamenLabel, prescripteurLabel, TYPE_EXAMEN_LABELS } from '@/lib/statusLabels';
import { etapeLabel, type Retour } from '@/lib/prochaineEtape';
import RetourAFaire from '@/components/RetourAFaire';
import { siteOf } from '@/lib/prescriptionContent';
import FloatingModal from '@/components/FloatingModal';
import { BoutonsRetourAnapath } from '@/components/RetoursAnapath';
import { peutSaisirResultat, isTechnicienUser, isSecretaireUser, isPathologisteUser } from '@/lib/roles';
import { useMiseAJour } from '@/lib/tempsReel';

interface AnapathRequest {
  id: string;
  anapathId: string;
  patientId: string;
  typeExamen: string;
  statut: string;
  createdAt: string;
  isExtemporane?: boolean;
  prelevement?: { site: string; description: string };
  resultat?: { conclusion?: string; details?: string } | null;
  validatedByUserId?: string | null;
  metadata?: Record<string, unknown> | null;
  patientInfo?: PatientInfo | null;
  examenSpeculum?: Record<string, unknown> | null;
  examenTechnique?: Record<string, unknown> | null;
  examenMacroscopique?: Record<string, unknown> | null;
  historique?: Retour[] | null;
  diagnosticCytoponction?: {
    sitePreleve?: string;
    organe?: string;
    fixation?: string;
    validatedByName?: string | null;
    validatedAt?: string | null;
  } | null;
}

// Le fil de travail technique = les examens en phase d'examen technique
// (acceptés par le technicien). La validation de l'examen technique bascule
// en EN_ATTENTE_PATHOLOGUE.
const TECHNICAL_STATUSES = ['EN_COURS'];
// Fil du technicien : il saisit et valide aussi le résultat (21/12/2026).
const TECHNICIEN_STATUSES = ['EN_COURS', 'EN_ATTENTE_PATHOLOGUE', 'EN_ATTENTE_VALIDATION'];
// Fil de travail « Commencer l'examen » (pathologiste) : cytoponctions en
// attente de diagnostic anticipé, examens techniques validés prêts pour
// l'examen demandé — et résultats déjà saisis (autosave) encore en attente
// de validation/signature finale.
const PATHOLOGIST_STATUSES = ['EN_ATTENTE_DIAGNOSTIC', 'EN_ATTENTE_PATHOLOGUE', 'EN_ATTENTE_VALIDATION'];
// Fil de travail de la secrétaire : saisie du résultat d'examen uniquement —
// ni diagnostic cytoponction (pathologiste), ni validation finale.
const SECRETARY_STATUSES = ['EN_ATTENTE_PATHOLOGUE', 'EN_ATTENTE_VALIDATION'];

const URGENCE_LABELS: Record<UrgenceLevel, string> = {
  STAT: 'Très urgent',
  URGENTE: 'Urgent',
  NORMALE: 'Normal',
};

/** Nom affichable du patient : nom complet enrichi (Accueil), sinon nom+prénom, sinon tiret. */
function patientDisplayName(req: { patientInfo?: { nomComplet?: string | null; nom?: string | null; prenom?: string | null } | null }): string {
  const info = req.patientInfo;
  const complet = info?.nomComplet?.trim();
  if (complet) return complet;
  const assemble = [info?.nom, info?.prenom].filter(Boolean).join(' ').trim();
  return assemble || '—';
}

export default function WorklistPage() {
  const router = useRouter();
  const { user, hasPermission } = useAuth();
  // Arrêt d'un examen (19/12/2026) : motif obligatoire ; permission
  // anapath:cancel, ou Major / Technicien (CHU, 20/12/2026).
  const peutArreter = hasPermission('anapath:cancel') || /major|technicien/i.test(user?.roleName ?? '');
  const [arretRequest, setArretRequest] = useState<AnapathRequest | null>(null);
  const [motifArret, setMotifArret] = useState('');
  const [arretEnCours, setArretEnCours] = useState(false);
  const [arretErreur, setArretErreur] = useState('');
  // Fil de travail accessible en lecture seule (Histotechnicien, Secrétaire).
  // SAISIE du résultat : secrétaire, pathologiste et technicien (21/12/2026),
  // comme sur la page détail.
  const canWrite = peutSaisirResultat(user);
  // Seul le technicien/histotechnicien traite l'examen technique au quotidien ;
  // le pathologiste peut aussi le prendre (second onglet) mais PAS le spéculum.
  const isTechnicien = isTechnicienUser(user);
  // La secrétaire saisit les résultats mais ne valide rien : pas d'onglet
  // « Examen technique », pas de diagnostic cytoponction (réservés au
  // pathologiste) — uniquement la liste des résultats à saisir.
  const isSecretaire = isSecretaireUser(user);
  const isPathologiste = isPathologisteUser(user);
  const { searchQuery } = useSearch();
  const [localQuery, setLocalQuery] = useState('');
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [filterUrgences, setFilterUrgences] = useState<UrgenceLevel[]>([]);
  const [filterStatuts, setFilterStatuts] = useState<string[]>([]);
  const [requests, setRequests] = useState<AnapathRequest[]>([]);
  const [filteredRequests, setFilteredRequests] = useState<AnapathRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRequest, setSelectedRequest] = useState<AnapathRequest | null>(null);
  const [modalPatient, setModalPatient] = useState<PatientInfo | null>(null);
  const [modalPatientLoading, setModalPatientLoading] = useState(false);
  const [speculumRequest, setSpeculumRequest] = useState<AnapathRequest | null>(null);
  const [techRequest, setTechRequest] = useState<AnapathRequest | null>(null);
  // Examen macroscopique (avant l'examen technique, tous les examens).
  const [macroRequest, setMacroRequest] = useState<AnapathRequest | null>(null);
  const [diagRequest, setDiagRequest] = useState<AnapathRequest | null>(null);
  // Le pathologiste a deux onglets : « Commencer l'examen » (défaut) et
  // « Examen technique » (identique au fil de travail du technicien).
  const [tab, setTab] = useState<'suivre' | 'technique'>('suivre');

  // Statuts affichés selon le rôle et l'onglet actif.
  const visibleStatuts = isTechnicien
    ? TECHNICIEN_STATUSES
    : isSecretaire
      ? SECRETARY_STATUSES
      : tab === 'suivre'
        ? PATHOLOGIST_STATUSES
        : TECHNICAL_STATUSES;

  useEffect(() => {
    fetchData();
  }, []);

  // Temps réel : rechargée sans écran de chargement à chaque changement.
  useMiseAJour(() => { void fetchData(true); });

  useEffect(() => {
    let filtered = requests.filter((req) => visibleStatuts.includes(req.statut));
    if (searchQuery.trim()) {
      filtered = filtered.filter((req) => matchesAnapathSearch(req, searchQuery));
    }
    if (localQuery.trim()) {
      filtered = filtered.filter((req) => matchesAnapathSearch(req, localQuery));
    }
    if (filterTypes.length > 0) {
      filtered = filtered.filter((req) => filterTypes.includes(req.typeExamen));
    }
    if (filterUrgences.length > 0) {
      filtered = filtered.filter((req) => filterUrgences.includes(getUrgenceLevel(req)));
    }
    if (filterStatuts.length > 0) {
      filtered = filtered.filter((req) => filterStatuts.includes(req.statut));
    }
    setFilteredRequests(sortByUrgencyThenArrival(filtered));
  }, [searchQuery, localQuery, filterTypes, filterUrgences, filterStatuts, requests, visibleStatuts.join(',')]);

  useEffect(() => {
    if (!selectedRequest?.id) return;
    setModalPatientLoading(true);
    if (selectedRequest.patientInfo?.nomComplet) {
      setModalPatient(selectedRequest.patientInfo);
      setModalPatientLoading(false);
      return;
    }
    getPatientForExamen(selectedRequest.id)
      .then((p) => setModalPatient(p))
      .catch(() => setModalPatient(null))
      .finally(() => setModalPatientLoading(false));
  }, [selectedRequest?.id, selectedRequest?.patientInfo]);

  const fetchData = async (silencieux = false) => {
    try {
      if (silencieux !== true) setLoading(true);
      const response = await axios.get(`${API_BASE}/anapath`);
      setRequests(response.data);
      setFilteredRequests(response.data);
    } catch (error) {
      console.error('Erreur:', error);
    } finally {
      setLoading(false);
    }
  };

  const getTypeLabel = (type: string) => typeExamenLabel(type);

  const handleSaisirResultat = (id: string) => {
    router.push(`/worklist/${id}`);
  };

  const isFcvPap = (req: AnapathRequest) => req.typeExamen === 'FCV_PAP';
  const speculumDone = (req: AnapathRequest) => Boolean(req.examenSpeculum);

  const openSpeculum = (req: AnapathRequest) => {
    setSelectedRequest(null);
    setSpeculumRequest(req);
  };

  const openExamenTechnique = (req: AnapathRequest) => {
    setSelectedRequest(null);
    setTechRequest(req);
  };

  const macroFait = (req: AnapathRequest) => Boolean(req.examenMacroscopique);
  const openMacro = (req: AnapathRequest) => {
    setSelectedRequest(null);
    setMacroRequest(req);
  };

  const openDiagnosticCytoponction = (req: AnapathRequest) => {
    setSelectedRequest(null);
    setDiagRequest(req);
  };

  const confirmerArret = async () => {
    if (!arretRequest || !motifArret.trim()) return;
    setArretEnCours(true);
    setArretErreur('');
    try {
      await axios.patch(`${API_BASE}/anapath/${arretRequest.id}`, {
        statut: 'ANNULEE',
        motifAnnulation: motifArret.trim(),
      });
      setArretRequest(null);
      setMotifArret('');
      fetchData(true);
    } catch {
      setArretErreur("L'arrêt n'a pas pu être enregistré. Réessayez.");
    } finally {
      setArretEnCours(false);
    }
  };

  const boutonArreter = (req: AnapathRequest) =>
    peutArreter ? (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setArretErreur('');
          setMotifArret('');
          setArretRequest(req);
        }}
        title="Arrêter l'examen (motif obligatoire)"
        className="p-2 text-red-500 hover:text-red-700 transition-colors inline-block"
      >
        <span className="material-symbols-outlined text-base">block</span>
      </button>
    ) : null;

  const renderActions = (req: AnapathRequest) => (
    <span className="inline-flex items-center">
      {renderActionPrincipale(req)}
      {boutonArreter(req)}
    </span>
  );

  const renderActionPrincipale = (req: AnapathRequest) => {
    // Cytoponction : diagnostic anticipé par le pathologiste avant l'examen technique.
    if (req.statut === 'EN_ATTENTE_DIAGNOSTIC') {
      return isPathologiste ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openDiagnosticCytoponction(req);
          }}
          title="Remplir le diagnostic"
          className="px-3 py-1.5 rounded-full bg-cyan-50 text-cyan-700 text-[10px] font-bold hover:bg-cyan-100 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
        >
          <span className="material-symbols-outlined text-xs">biotech</span>
          Remplir le diagnostic
        </button>
      ) : null;
    }

    // Phase pathologiste : seul l'examen demandé (le vrai résultat) reste à
    // saisir/valider — y compris un résultat déjà autosauvegardé.
    if (req.statut === 'EN_ATTENTE_PATHOLOGUE' || req.statut === 'EN_ATTENTE_VALIDATION') {
      return canWrite ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleSaisirResultat(req.id);
          }}
          title="Saisir le résultat d'examen"
          className="p-2 text-primary hover:text-primary/70 transition-colors inline-block"
        >
          <span className="material-symbols-outlined text-base">edit_note</span>
        </button>
      ) : null;
    }

    // Phase examen technique.
    // FCV / Pap test : le spéculum est un préalable obligatoire — tant qu'il
    // n'est pas validé (par le technicien), pas d'examen technique possible.
    if (isFcvPap(req) && !speculumDone(req)) {
      return isTechnicien ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openSpeculum(req);
          }}
          title="Examen au spéculum (préalable obligatoire)"
          className="p-2 text-primary hover:text-primary/70 transition-colors inline-block"
        >
          <span className="material-symbols-outlined text-base">visibility</span>
        </button>
      ) : (
        <span className="inline-block px-2 py-1 rounded text-[10px] italic text-slate-400">
          En attente du spéculum
        </span>
      );
    }
    if (!macroFait(req)) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openMacro(req);
          }}
          title="Examen macroscopique (avant l'examen technique)"
          className="px-3 py-1.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-bold hover:bg-amber-100 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
        >
          <span className="material-symbols-outlined text-xs">zoom_in</span>
          Examen macroscopique
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          openExamenTechnique(req);
        }}
        title="Examen technique"
        className="p-2 text-primary hover:text-primary/70 transition-colors inline-block"
      >
        <span className="material-symbols-outlined text-base">science</span>
      </button>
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

  return (
    <div className="flex min-h-[calc(100vh-4rem)] bg-[#F8F9FB] text-[#0F172A]">
      <main className="flex-1 min-h-[calc(100vh-4rem)] flex flex-col w-full">
        <div className="flex-1 p-6 w-full">
          <div className="mb-6">
            <h2 className="text-2xl font-black text-[#004A66] tracking-tight">
              {isTechnicien ? 'Fil de travail technique' : 'Fil de travail'}
            </h2>
            <p className="text-[#64748B] text-sm mt-1">
              {isTechnicien
                ? "Examens à réaliser, puis résultats à saisir et à valider"
                : isSecretaire
                  ? "Saisissez le résultat d'examen — la validation finale revient au pathologiste ou au technicien"
                  : "Commencez l'examen demandé pour les prélèvements prêts — la saisie du résultat puis la validation s'effectuent dans l'onglet « Commencer l'examen »"}
            </p>
          </div>

          {!isTechnicien && !isSecretaire && (
            <div className="sticky top-[76px] z-30 w-fit mb-4 flex gap-1 p-1 bg-slate-100 rounded-xl shadow-md ring-1 ring-slate-300/50">
              <button
                type="button"
                onClick={() => setTab('suivre')}
                className={`px-5 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  tab === 'suivre'
                    ? 'bg-white text-[#00284d] shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Commencer l&apos;examen
              </button>
              <button
                type="button"
                onClick={() => setTab('technique')}
                className={`px-5 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  tab === 'technique'
                    ? 'bg-white text-[#00284d] shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Examen technique
              </button>
            </div>
          )}

          <UrgenceStatsCards requests={filteredRequests} />

          <div className="flex items-end justify-between gap-3 mb-4 flex-wrap">
            <LocalSearchBox value={localQuery} onChange={setLocalQuery} placeholder="Rechercher dans le fil de travail..." />
            <FilterButton
              inline
              sections={[
                {
                  key: 'urgence',
                  label: 'Urgence',
                  placeholder: 'Toutes les urgences',
                  options: (Object.keys(URGENCE_LABELS) as UrgenceLevel[]).map((lvl) => ({
                    value: lvl,
                    label: URGENCE_LABELS[lvl],
                  })),
                  value: filterUrgences,
                  onChange: (v) => setFilterUrgences(v as UrgenceLevel[]),
                },
                {
                  key: 'type',
                  label: "Type d'examen",
                  placeholder: 'Tous les examens',
                  multiple: true,
                  options: Object.entries(TYPE_EXAMEN_LABELS).map(([code, label]) => ({ value: code, label })),
                  value: filterTypes,
                  onChange: setFilterTypes,
                },
                {
                  key: 'statut',
                  label: 'Statut',
                  placeholder: 'Tous les statuts',
                  options: visibleStatuts.map((statut) => ({
                    value: statut,
                    label: statusLabel(statut),
                  })),
                  value: filterStatuts,
                  onChange: setFilterStatuts,
                },
              ]}
            />
          </div>

          <div className="bg-white rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden border border-[#F1F5F9]">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-[#0F172A]">
                <thead className="bg-[#F8FAFC] text-[11px] font-bold text-[#64748B] uppercase tracking-wider border-b border-[#F1F5F9]">
                  <tr><th className="px-4 py-3 text-left">Patient</th><th className="px-4 py-3 text-left">Type examen</th><th className="px-4 py-3 text-left">Prélèvement</th><th className="px-4 py-3 text-left">Statut</th><th className="px-4 py-3 text-left">Date</th><th className="px-4 py-3 text-center">Actions</th></tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filteredRequests.map((req) => {
                    const urgence = getUrgenceLevel(req);
                    return (
                      <tr
                        key={req.id}
                        onClick={() => setSelectedRequest(req)}
                        className={`transition-colors group cursor-pointer ${
                          urgence === 'STAT'
                            ? 'bg-red-50 hover:bg-red-100/60'
                            : urgence === 'URGENTE'
                              ? 'bg-amber-50 hover:bg-amber-100/60'
                              : 'hover:bg-[#006A8C]/5'
                        }`}
                      >
                        <td className="px-4 py-3.5 font-medium">{patientDisplayName(req)}</td>
                        <td className="px-4 py-3.5">
                          <span className="px-2 py-0.5 rounded-full bg-[#F0F7FF] text-[#006A8C] text-[10px] font-bold inline-flex items-center gap-1">
                            {getTypeLabel(req.typeExamen)}
                            {urgence === 'STAT' && (
                              <span className="px-1.5 py-px rounded-full bg-red-600 text-white text-[7px] leading-normal font-bold stat-pulse whitespace-nowrap">
                                TRES URGENT
                              </span>
                            )}
                            {urgence === 'URGENTE' && (
                              <span className="px-1 py-px rounded-full bg-orange-500 text-white text-[7px] leading-normal font-bold">
                                URGENT
                              </span>
                            )}
                          </span>
                          {prescripteurLabel(req.metadata) && (
                            <span className="block mt-1 text-[10px] font-semibold text-slate-500">{prescripteurLabel(req.metadata)}</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-500">
                          {siteOf(req) ? (
                            <div>
                              <span className="font-semibold text-slate-700">{siteOf(req)}</span>
                              {req.prelevement?.description && (
                                <span className="block text-slate-400 mt-0.5">{req.prelevement.description}</span>
                              )}
                            </div>
                          ) : '-'}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            req.statut === 'EN_ATTENTE_VALIDATION'
                              ? 'bg-amber-100 text-amber-800'
                              : statusColors[req.statut] || 'bg-gray-100 text-gray-700'
                          }`}>
                            {etapeLabel(req)}
                          </span>
                          <RetourAFaire demande={req} compact />
                        </td>
                        <td className="px-4 py-3.5 text-slate-500 text-xs">
                          <div>{formatDateTime(req.createdAt)}</div>
                          <div className="text-[10px] text-slate-400">{formatRelativeTime(req.createdAt)}</div>
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="flex items-center justify-center gap-1">{renderActions(req)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredRequests.length === 0 && (
                <div className="text-center py-10 text-slate-400">
                  {isTechnicien || tab === 'technique'
                    ? 'Le fil de travail technique est vide — aucun examen en cours.'
                    : 'Aucun examen prêt pour l\'examen demandé.'}
                </div>
              )}
            </div>
          </div>
          <div className="mt-6 text-center text-xs text-slate-400">Total: {filteredRequests.length} demande(s)</div>
        </div>
      </main>

      {selectedRequest && (
        <FloatingModal
          open
          onClose={() => setSelectedRequest(null)}
          icon="description"
          title="Détail de la prescription"
        >
          <RetourAFaire demande={selectedRequest} />
          <PrescriptionDetails
                request={selectedRequest}
                patient={modalPatient}
                patientLoading={modalPatientLoading}
                historiqueButton={
                  <PatientHistoriqueButton
                    entries={requests.filter((r) => r.patientId === selectedRequest.patientId && r.id !== selectedRequest.id)}
                  />
                }
              />
              <div className="flex flex-col items-center gap-2 mt-6">
                {selectedRequest.statut === 'EN_ATTENTE_DIAGNOSTIC' ? (
                  isPathologiste ? (
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <BoutonsRetourAnapath
                        requestId={selectedRequest.id}
                        onFait={() => { setSelectedRequest(null); fetchData(true); }}
                      />
                      <button
                        onClick={() => openDiagnosticCytoponction(selectedRequest)}
                        className="px-8 py-3 bg-[#006A8C] text-white font-bold rounded-xl shadow-sm hover:bg-[#005a76] transition-colors flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined">biotech</span>
                        Remplir le diagnostic
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">Consultation en lecture seule</p>
                  )
                ) : selectedRequest.statut === 'EN_ATTENTE_PATHOLOGUE' || selectedRequest.statut === 'EN_ATTENTE_VALIDATION' ? (
                  canWrite ? (
                    <button
                      onClick={() => handleSaisirResultat(selectedRequest.id)}
                      className="px-8 py-3 bg-green-600 text-white font-bold rounded-full shadow-md hover:bg-green-700 transition-colors flex items-center gap-2"
                    >
                      <span className="material-symbols-outlined">edit_note</span>
                      Saisir le résultat d'examen
                    </button>
                  ) : (
                    <p className="text-xs text-slate-400">Consultation en lecture seule</p>
                  )
                ) : (
                  <>
                    {isFcvPap(selectedRequest) && !speculumDone(selectedRequest) ? (
                      isTechnicien ? (
                        <button
                          onClick={() => openSpeculum(selectedRequest)}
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
                    ) : !macroFait(selectedRequest) ? (
                      <button
                        onClick={() => openMacro(selectedRequest)}
                        className="px-8 py-3 bg-amber-600 text-white font-bold rounded-xl shadow-sm hover:bg-amber-700 transition-colors flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined">zoom_in</span>
                        Examen macroscopique
                      </button>
                    ) : (
                      <button
                        onClick={() => openExamenTechnique(selectedRequest)}
                        className="px-8 py-3 bg-[#004A66] text-white font-bold rounded-xl shadow-sm hover:bg-[#003847] transition-colors flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined">science</span>
                        Examen technique
                      </button>
                    )}
                  </>
                )}
              </div>
        </FloatingModal>
      )}

      {speculumRequest && isTechnicien && (
        <ExamenSpeculumForm
          requestId={speculumRequest.id}
          anapathId={speculumRequest.anapathId}
          patientName={patientDisplayName(speculumRequest)}
          initialData={speculumRequest.examenSpeculum}
          prescripteurNom={((speculumRequest.metadata?.prescripteurNom as string | undefined) || (speculumRequest.metadata?.nomMedecinPrescripteur as string | undefined)) ?? null}
          onClose={() => setSpeculumRequest(null)}
          onSaved={async () => {
            setSpeculumRequest(null);
            await fetchData();
          }}
        />
      )}

      {techRequest && (
        <ExamenTechniqueForm
          requestId={techRequest.id}
          anapathId={techRequest.anapathId}
          patientName={patientDisplayName(techRequest)}
          retour={<RetourAFaire demande={techRequest} />}
          initialData={techRequest.examenTechnique}
          examenSpeculum={techRequest.examenSpeculum}
          diagnosticCytoponction={techRequest.diagnosticCytoponction}
          examenMacroscopique={techRequest.examenMacroscopique}
          onClose={() => setTechRequest(null)}
          onSaved={async () => {
            setTechRequest(null);
            await fetchData();
          }}
        />
      )}

      {macroRequest && (
        <ExamenTechniqueForm
          etape="macroscopique"
          requestId={macroRequest.id}
          anapathId={macroRequest.anapathId}
          patientName={patientDisplayName(macroRequest)}
          retour={<RetourAFaire demande={macroRequest} />}
          initialData={macroRequest.examenMacroscopique}
          examenSpeculum={macroRequest.examenSpeculum}
          diagnosticCytoponction={macroRequest.diagnosticCytoponction}
          onClose={() => setMacroRequest(null)}
          onSaved={async () => {
            setMacroRequest(null);
            await fetchData();
          }}
        />
      )}

      {diagRequest && (
        <DiagnosticCytoponctionForm
          requestId={diagRequest.id}
          anapathId={diagRequest.anapathId}
          patientName={patientDisplayName(diagRequest)}
          initialData={diagRequest.diagnosticCytoponction}
          onClose={() => setDiagRequest(null)}
          onSaved={async () => {
            setDiagRequest(null);
            await fetchData();
          }}
        />
      )}
      {arretRequest && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0F172A]/40 p-4" onClick={() => !arretEnCours && setArretRequest(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-[95vw] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="bg-red-600 px-5 py-4 flex items-center gap-3">
              <span className="material-symbols-outlined text-white text-2xl">block</span>
              <h3 className="text-white font-bold text-base">Arrêter l&apos;examen</h3>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-sm text-slate-600">
                {patientDisplayName(arretRequest)} — {typeExamenLabel(arretRequest.typeExamen)}
              </p>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Motif de l&apos;arrêt <span className="text-red-500">*</span>
              </label>
              <textarea
                value={motifArret}
                onChange={(e) => setMotifArret(e.target.value)}
                rows={4}
                autoFocus
                placeholder="Expliquez pourquoi l'examen est arrêté…"
                className="w-full p-3 border rounded-lg border-slate-200 focus:border-red-400 focus:ring-2 focus:ring-red-100 outline-none text-sm"
              />
              {arretErreur && <p className="text-sm text-red-600">{arretErreur}</p>}
            </div>
            <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-100">
              <button type="button" disabled={arretEnCours} onClick={() => setArretRequest(null)} className="px-5 py-2 rounded-full text-sm font-semibold text-slate-600 hover:bg-slate-100">
                Retour
              </button>
              <button
                type="button"
                disabled={arretEnCours || !motifArret.trim()}
                onClick={confirmerArret}
                className="px-5 py-2 rounded-full bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {arretEnCours ? 'Arrêt…' : "Arrêter l'examen"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
