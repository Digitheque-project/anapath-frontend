'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import UrgenceStatsCards from '@/components/UrgenceStatsCards';
import LocalSearchBox from '@/components/LocalSearchBox';
import FilterButton from '@/components/FilterButton';
import PrescriptionDetails from '@/components/PrescriptionDetails';
import PatientHistoriqueButton, { type HistoriqueEntry } from '@/components/PatientHistoriqueButton';
import { PatientInfo } from '@/components/PatientIdentitySection';
import { useSearch } from '@/components/SearchContext';
import axios from 'axios';
import { API_BASE, getPatientForExamen } from '@/lib/api';
import { filterAndSortAnapathRequests, matchesAnapathSearch } from '@/lib/searchAnapath';
import { formatDateTime, formatRelativeTime, formatDateLong } from '@/lib/dateFormat';
import { typeExamenLabel, prescripteurLabel, TYPE_EXAMEN_LABELS } from '@/lib/statusLabels';
import FloatingModal from '@/components/FloatingModal';
import EtapesExamen from '@/components/EtapesExamen';
import { useMiseAJour } from '@/lib/tempsReel';
import { dansIntervalle, regrouperParPatient } from '@/lib/regrouperParPatient';

interface AnapathRequest {
  id: string;
  anapathId: string;
  patientId: string;
  typeExamen: string;
  statut: string;
  createdAt: string;
  validatedAt: string | null;
  validatedByUserId: string | null;
  validatedByName?: string | null;
  resultat: { conclusion: string; details: string } | null;
  prelevement?: {
    site?: string;
    description?: string;
    clinicalData?: { treatmentType?: string; suspicion?: string; clinicalNotes?: string };
  } | null;
  metadata?: Record<string, unknown> | null;
  isExtemporane?: boolean;
  patientInfo?: PatientInfo | null;
}

const TYPE_LABELS = TYPE_EXAMEN_LABELS;

/** Nom affichable du patient : nom complet enrichi (Accueil), sinon nom+prénom, sinon tiret. */
function patientDisplayName(req: { patientInfo?: PatientInfo | null }): string {
  const info = req.patientInfo;
  const complet = info?.nomComplet?.trim();
  if (complet) return complet;
  const assemble = [info?.nom, info?.prenom].filter(Boolean).join(' ').trim();
  return assemble || '—';
}

export default function ArchivesPage() {
  const { searchQuery } = useSearch();
  const [localQuery, setLocalQuery] = useState('');
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [requests, setRequests] = useState<AnapathRequest[]>([]);
  const [filteredRequests, setFilteredRequests] = useState<AnapathRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRequest, setSelectedRequest] = useState<AnapathRequest | null>(null);
  const [modalPatient, setModalPatient] = useState<PatientInfo | null>(null);
  const [modalPatientLoading, setModalPatientLoading] = useState(false);
  const [exportingModal, setExportingModal] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [patientHistorique, setPatientHistorique] = useState<HistoriqueEntry[]>([]);
  // Filtre par date (date de validation, sinon de création), appliqué aussitôt.
  const [dateDebut, setDateDebut] = useState('');
  const [dateFin, setDateFin] = useState('');
  // Patients dont les archives plus anciennes sont dépliées.
  const [ouverts, setOuverts] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetchData();
  }, []);

  // Temps réel : rechargée sans écran de chargement à chaque changement.
  useMiseAJour(() => { void fetchData(true); });

  useEffect(() => {
    let filtered = requests;
    if (filterTypes.length > 0) filtered = filtered.filter((req) => filterTypes.includes(req.typeExamen));
    if (localQuery.trim()) filtered = filtered.filter((req) => matchesAnapathSearch(req, localQuery));
    if (dateDebut || dateFin) filtered = filtered.filter((req) => dansIntervalle(req.validatedAt || req.createdAt, dateDebut, dateFin));
    setFilteredRequests(filterAndSortAnapathRequests(filtered, searchQuery));
  }, [searchQuery, localQuery, filterTypes, requests, dateDebut, dateFin]);

  // Une seule archive par patient : ses examens regroupés, patients classés par
  // la date de leur dernier examen archivé (le plus récent en haut).
  const groupes = useMemo(
    () => regrouperParPatient(filteredRequests, (r) => r.patientId, (r) => r.validatedAt || r.createdAt),
    [filteredRequests],
  );
  const basculer = (cle: string) =>
    setOuverts((prev) => {
      const suivant = new Set(prev);
      if (suivant.has(cle)) suivant.delete(cle);
      else suivant.add(cle);
      return suivant;
    });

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

  // La liste locale ne contient que les examens VALIDE : on va chercher
  // l'historique complet du patient (tous statuts) côté serveur.
  useEffect(() => {
    if (!selectedRequest?.patientId) {
      setPatientHistorique([]);
      return;
    }
    axios.get(`${API_BASE}/anapath`, { params: { patientId: selectedRequest.patientId } })
      .then((res) => setPatientHistorique(
        (res.data as AnapathRequest[]).filter((r) => r.id !== selectedRequest.id),
      ))
      .catch(() => setPatientHistorique([]));
  }, [selectedRequest?.patientId, selectedRequest?.id]);

  const fetchData = async (silencieux = false) => {
    try {
      if (silencieux !== true) setLoading(true);
      const response = await axios.get(`${API_BASE}/anapath`);
      // Examens terminés : validés, et annulés (avec leur motif) — 28/11/2026.
      const validatedRequests = response.data.filter((req: AnapathRequest) => req.statut === 'VALIDE' || req.statut === 'ANNULEE');
      setRequests(validatedRequests);
      setFilteredRequests(validatedRequests);
    } catch (error) {
      console.error('Erreur:', error);
    } finally {
      setLoading(false);
    }
  };

  const getTypeLabel = (type: string) => typeExamenLabel(type);

  const getTypeBadge = (type: string) => {
    const colors: Record<string, string> = {
      BIOPSIE: 'bg-blue-100 text-blue-700',
      FCV_PAP: 'bg-purple-100 text-purple-700',
      CYT0PONCTION: 'bg-green-100 text-emerald-700',
      LIQUIDE: 'bg-yellow-100 text-yellow-700',
      EXTEMPORANE_STAT: 'bg-red-100 text-red-700',
      POS: 'bg-indigo-100 text-indigo-700',
      POC: 'bg-pink-100 text-pink-700',
    };
    return colors[type] || 'bg-gray-100 text-gray-700';
  };

  const handleDownloadPDF = async (req: AnapathRequest, e: React.MouseEvent) => {
    e.stopPropagation();
    setDownloadingId(req.id);
    try {
      const patient = req.patientInfo?.nomComplet ? req.patientInfo : await getPatientForExamen(req.id);
      const { generatePDF } = await import('@/lib/generatePDF');
      await generatePDF(req, patient);
    } catch (error) {
      console.error('Erreur PDF:', error);
      alert('Erreur lors de la génération du PDF');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleExportModalPDF = async () => {
    if (!selectedRequest) return;
    setExportingModal(true);
    try {
      const { generatePDF } = await import('@/lib/generatePDF');
      await generatePDF(selectedRequest, modalPatient);
    } catch (error) {
      console.error('Erreur PDF:', error);
      alert('Erreur lors de la génération du PDF');
    } finally {
      setExportingModal(false);
    }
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
            <h2 className="text-2xl font-black text-[#004A66] tracking-tight">Examens archivés</h2>
            <p className="text-[#64748B] text-sm mt-1">Registre des comptes-rendus validés</p>
          </div>

          <UrgenceStatsCards requests={filteredRequests} />

          <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
            <LocalSearchBox value={localQuery} onChange={setLocalQuery} placeholder="Rechercher dans les archives..." />
            <div className="flex items-center gap-2 text-xs font-semibold text-[#64748B]">
              <label className="flex items-center gap-1.5">
                Du
                <input
                  type="date"
                  value={dateDebut}
                  max={dateFin || undefined}
                  onChange={(e) => setDateDebut(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A] text-xs"
                />
              </label>
              <label className="flex items-center gap-1.5">
                au
                <input
                  type="date"
                  value={dateFin}
                  min={dateDebut || undefined}
                  onChange={(e) => setDateFin(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A] text-xs"
                />
              </label>
              {(dateDebut || dateFin) && (
                <button
                  type="button"
                  onClick={() => { setDateDebut(''); setDateFin(''); }}
                  className="px-2 py-1 rounded-lg text-[#006A8C] hover:bg-[#006A8C]/10"
                >
                  Effacer
                </button>
              )}
            </div>
            <FilterButton
              sections={[
                {
                  key: 'type',
                  label: "Type d'examen",
                  placeholder: 'Tous les examens',
                  multiple: true,
                  options: Object.entries(TYPE_LABELS).map(([code, label]) => ({ value: code, label })),
                  value: filterTypes,
                  onChange: setFilterTypes,
                },
              ]}
            />
          </div>

          <div className="bg-white rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden border border-[#F1F5F9]">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-[#0F172A]">
                <thead className="bg-[#F8FAFC] text-[11px] font-bold text-[#64748B] uppercase tracking-wider border-b border-[#F1F5F9]">
                  <tr>
                    <th className="px-4 py-3 text-left">Patient</th>
                    <th className="px-4 py-3 text-left">Type examen</th>
                    <th className="px-4 py-3 text-left">Diagnostic</th>
                    <th className="px-4 py-3 text-left">Validé par</th>
                    <th className="px-4 py-3 text-left">Date validation</th>
                    <th className="px-4 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {groupes.map((g) => {
                    const ouvert = ouverts.has(g.cle);
                    const autres = g.elements.length - 1;
                    const ligne = (req: AnapathRequest, principale: boolean) => (
                      <tr
                        key={req.id}
                        onClick={() => setSelectedRequest(req)}
                        className={`hover:bg-[#006A8C]/5 transition-colors group cursor-pointer ${principale ? '' : 'bg-[#F8FAFC]'}`}
                      >
                        <td className="px-4 py-3.5 font-medium">
                          {principale ? (
                            <div className="flex items-center gap-2">
                              <span>{patientDisplayName(req)}</span>
                              {autres > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); basculer(g.cle); }}
                                  title={ouvert ? 'Masquer les examens précédents' : 'Voir les examens précédents'}
                                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#006A8C]/10 text-[#006A8C] text-[10px] font-bold hover:bg-[#006A8C]/20"
                                >
                                  {g.elements.length} examens
                                  <span className="material-symbols-outlined text-sm">{ouvert ? 'expand_less' : 'expand_more'}</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="pl-4 text-xs text-slate-400">↳ examen précédent</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getTypeBadge(req.typeExamen)}`}>
                            {getTypeLabel(req.typeExamen)}
                          </span>
                          {prescripteurLabel(req.metadata) && (
                            <span className="block mt-1 text-[10px] font-semibold text-slate-500">{prescripteurLabel(req.metadata)}</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 max-w-xs truncate text-slate-600">{req.resultat?.conclusion || '-'}</td>
                        <td className="px-4 py-3.5 text-slate-500 text-xs">{req.validatedByName || '-'}</td>
                        <td className="px-4 py-3.5 text-slate-500 text-xs">
                          {req.validatedAt ? (
                            <>
                              <div>{formatDateTime(req.validatedAt)}</div>
                              <div className="text-[10px] text-slate-400">{formatRelativeTime(req.validatedAt)}</div>
                            </>
                          ) : '-'}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <button
                            type="button"
                            onClick={(e) => handleDownloadPDF(req, e)}
                            disabled={downloadingId === req.id}
                            title="Télécharger le PDF"
                            className="p-2 text-slate-400 hover:text-primary transition-colors inline-block disabled:opacity-50"
                          >
                            <span className="material-symbols-outlined text-base">
                              {downloadingId === req.id ? 'progress_activity' : 'download'}
                            </span>
                          </button>
                        </td>
                      </tr>
                    );
                    return (
                      <Fragment key={g.cle}>
                        {ligne(g.derniere, true)}
                        {ouvert && g.elements.slice(1).map((req) => ligne(req, false))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {filteredRequests.length === 0 && (
                <div className="text-center py-12 text-slate-400">
                  <span className="material-symbols-outlined text-5xl">inbox</span>
                  <p className="mt-2">Aucune archive trouvée</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {selectedRequest && (
        <FloatingModal
          open
          onClose={() => setSelectedRequest(null)}
          icon="description"
          title="Détails de l'examen"
        >
          <PrescriptionDetails
            request={selectedRequest}
            patient={modalPatient}
            patientLoading={modalPatientLoading}
            historiqueButton={<PatientHistoriqueButton entries={patientHistorique} />}
          />

              {/* Tout le déroulé : prescription, prélèvement, spéculum, examen technique
                  (compte rendu), diagnostic, résultat, validation, annulation. */}
              <EtapesExamen request={selectedRequest} />

              <div className="flex justify-center mt-6">
                <button
                  onClick={handleExportModalPDF}
                  disabled={exportingModal}
                  className="flex items-center gap-2 px-6 py-2.5 bg-[#006A8C] text-white rounded-xl hover:bg-[#005a76] transition-colors font-bold disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base">
                    {exportingModal ? 'progress_activity' : 'picture_as_pdf'}
                  </span>
                  {exportingModal ? 'Génération...' : 'Exporter PDF'}
                </button>
              </div>
        </FloatingModal>
      )}
    </div>
  );
}
