'use client';

import { alerteModale } from "../lib/boite-dialogue";
import { useState } from 'react';
import axios from 'axios';
import { API_BASE } from '@/lib/api';
import { appendFinalSegment } from '@/lib/formatTranscript';
import VoiceRecorder from '@/components/VoiceRecorder';
import FloatingModal from '@/components/FloatingModal';

interface ExamenTechniqueData {
  compteRendu?: string;
  validatedByName?: string | null;
  validatedAt?: string | null;
}

interface ExamenTechniqueFormProps {
  requestId: string;
  anapathId?: string;
  patientName?: string;
  initialData?: ExamenTechniqueData | null;
  /** Étape faite avant l'examen technique (spéculum du FCV, diagnostic de cytoponction) : rappelée en lecture seule. */
  examenSpeculum?: Record<string, any> | null;
  diagnosticCytoponction?: Record<string, any> | null;
  /** Examen macroscopique (avant) ou examen technique (après). */
  etape?: 'macroscopique' | 'technique';
  /** Examen macroscopique déjà validé, rappelé à l'examen technique. */
  examenMacroscopique?: Record<string, any> | null;
  /** Recoupe ou reprélèvement à l'origine de cet examen (motif du médecin). */
  retour?: React.ReactNode;
  onClose: () => void;
  onSaved: () => void;
}

export default function ExamenTechniqueForm({
  requestId,
  anapathId,
  patientName,
  initialData,
  examenSpeculum,
  diagnosticCytoponction,
  etape = 'technique',
  examenMacroscopique,
  retour,
  onClose,
  onSaved,
}: ExamenTechniqueFormProps) {
  const macro = etape === 'macroscopique';
  const nomEtape = macro ? 'examen macroscopique' : 'examen technique';
  const NomEtape = macro ? 'Examen macroscopique' : 'Examen technique';
  // Ce qui a été saisi à l'étape précédente, utile au technicien pour rédiger son compte rendu.
  const etapePrecedente: { titre: string; champs: [string, string | undefined][] } | null = !macro && examenMacroscopique
    ? {
        titre: 'Examen macroscopique (étape précédente)',
        champs: [
          ['Compte rendu', examenMacroscopique.compteRendu],
          ['Validé par', examenMacroscopique.validatedByName],
        ],
      }
    : examenSpeculum
    ? {
        titre: 'Examen au spéculum (étape précédente)',
        champs: [
          ['Date', examenSpeculum.dateExamen ? new Date(examenSpeculum.dateExamen).toLocaleDateString('fr-FR') : undefined],
          ['Prélèvement', examenSpeculum.prelevementDetails],
          ['Fixation', examenSpeculum.fixation],
          ['Observations cliniques', examenSpeculum.observations],
          ['Préleveur', examenSpeculum.preleveurSignature],
        ],
      }
    : diagnosticCytoponction
      ? {
          titre: 'Diagnostic de cytoponction (étape précédente)',
          champs: [
            ['Site prélevé', diagnosticCytoponction.sitePreleve],
            ['Organe concerné', diagnosticCytoponction.organe],
            ['Fixation', diagnosticCytoponction.fixation],
            ['Validé par', diagnosticCytoponction.validatedByName],
          ],
        }
      : null;
  const alreadyValidated = Boolean(initialData?.compteRendu);
  const [compteRendu, setCompteRendu] = useState(initialData?.compteRendu ?? '');
  const [interim, setInterim] = useState('');
  const [saving, setSaving] = useState(false);

  const isValid = compteRendu.trim() !== '';

  // Colle la transcription en direct au texte définitif, sans dédoubler les séparateurs.
  const withInterim = (committed: string, interimText: string): string => {
    if (!interimText) return committed;
    if (interimText.startsWith('\n')) return committed + interimText;
    return committed.trim() ? `${committed} ${interimText}` : interimText;
  };

  const handleSubmit = async () => {
    if (!isValid || alreadyValidated) return;
    setSaving(true);
    try {
      await axios.patch(`${API_BASE}/anapath/${requestId}/${macro ? 'examen-macroscopique' : 'examen-technique'}`, {
        compteRendu: compteRendu.trim(),
      });
      onSaved();
    } catch (error) {
      console.error(`Erreur validation ${nomEtape}:`, error);
      const m = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
      alerteModale(typeof m === 'string' && m ? m : `Erreur lors de la validation de l'${nomEtape}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FloatingModal
      open
      onClose={onClose}
      icon="science"
      title={NomEtape}
      maxWidthPx={672}
      bodyClassName="p-4 space-y-4"
    >
      <div>
          {retour}
          <p className="text-xs text-on-surface-variant bg-primary/5 border border-primary/10 rounded-lg p-2.5">
            {anapathId ? `${anapathId} — ` : ''}{patientName || 'Patient'} — compte rendu de l&apos;{nomEtape}.{' '}
            {macro
              ? "La validation ouvre l'examen technique."
              : 'La validation clôt le travail du technicien et notifie le pathologiste.'}
          </p>

          {etapePrecedente && (
            <div className="rounded-lg border border-primary/15 bg-surface-container-low p-3">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-primary">{etapePrecedente.titre}</p>
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                {etapePrecedente.champs.filter(([, v]) => v && String(v).trim()).map(([libelle, valeur]) => (
                  <div key={libelle} className={libelle === 'Observations cliniques' ? 'sm:col-span-2' : ''}>
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-on-surface-variant">{libelle}</dt>
                    <dd className="whitespace-pre-wrap text-sm text-on-surface">{valeur}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
              Compte rendu d&apos;{nomEtape} <span className="text-red-500">*</span>
            </label>
            {!alreadyValidated && (
              <div className="flex justify-end">
                <VoiceRecorder
                  hideTextArea
                  statusIdleText="Dicter le compte rendu"
                  onTranscriptChange={(data) => setInterim(data.interim ?? '')}
                  onRestart={() => {
                    setCompteRendu('');
                    setInterim('');
                  }}
                  onFinalTranscript={(text, meta) =>
                    setCompteRendu((prev) => appendFinalSegment(prev, text, meta?.startsAfterPause ?? false))
                  }
                />
              </div>
            )}
            <textarea
              value={withInterim(compteRendu, interim)}
              onChange={(e) => {
                setCompteRendu(e.target.value);
                setInterim('');
              }}
              readOnly={alreadyValidated}
              placeholder={macro ? 'Aspect, dimensions, poids, couleur, consistance, prélèvements effectués... (champ libre)' : 'Techniques réalisées, qualité du matériel, macro/micro... (champ libre)'}
              rows={8}
              className="w-full p-3 bg-surface-container-low border border-outline-variant rounded-lg text-sm text-on-surface resize-none focus:ring-2 focus:ring-primary/20 outline-none disabled:bg-slate-100 disabled:cursor-not-allowed"
            />
          </div>

          {alreadyValidated && (
            <p className="text-xs text-emerald-700 bg-green-50 border border-green-200 rounded-lg p-2.5 flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm">check_circle</span>
              {NomEtape} déjà validé
              {initialData?.validatedByName ? ` par ${initialData.validatedByName}` : ''}
              {initialData?.validatedAt
                ? ` le ${new Date(initialData.validatedAt).toLocaleDateString('fr-FR')} à ${new Date(initialData.validatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                : ''}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 p-4 border-t border-outline-variant/30">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full border border-outline-variant text-on-surface-variant text-sm font-semibold hover:bg-surface-container-low"
          >
            Fermer
          </button>
          {!alreadyValidated && (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!isValid || saving}
              className={`px-6 py-2 rounded-full text-sm font-semibold flex items-center gap-2 transition-colors ${
                isValid && !saving ? 'bg-primary text-white hover:opacity-90' : 'bg-gray-300 text-gray-500 cursor-not-allowed'
              }`}
            >
              <span className="material-symbols-outlined text-base">
                {saving ? 'progress_activity' : 'check_circle'}
              </span>
              {saving ? 'Validation...' : `Valider l'${nomEtape}`}
            </button>
          )}
        </div>
    </FloatingModal>
  );
}
