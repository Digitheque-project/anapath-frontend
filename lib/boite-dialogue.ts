/**
 * Messages de la plateforme, à la place des fenêtres du navigateur
 * (alert / confirm / prompt). Fichier identique dans tous les services :
 * toute retouche est à recopier partout.
 */

type Ton = "info" | "succes" | "attention" | "erreur";

interface OptionsBoite {
  titre?: string;
  /** Ligne mise en valeur sous le message (nom du patient…). */
  detail?: string | null;
  oui?: string;
  non?: string;
  ton?: Ton;
}

interface OptionsSaisie extends OptionsBoite {
  valeur?: string;
  /** Interdit de valider tant que rien n'est écrit. */
  obligatoire?: boolean;
}

const COULEURS: Record<Ton, { fond: string; trait: string; bouton: string; icone: string }> = {
  info: { fond: "#E6F4F9", trait: "#006A8C", bouton: "#006A8C", icone: "M12 16v-5M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" },
  succes: { fond: "#E8F8EF", trait: "#15803D", bouton: "#006A8C", icone: "M8 12.5l2.7 2.7L16 9.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" },
  attention: { fond: "#FEF3E2", trait: "#B45309", bouton: "#006A8C", icone: "M12 9v4M12 17h.01M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0" },
  erreur: { fond: "#FDECEC", trait: "#DC2626", bouton: "#DC2626", icone: "M15 9l-6 6M9 9l6 6M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" },
};

function creer<K extends keyof HTMLElementTagNameMap>(balise: K, style: string, texte?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(balise);
  e.style.cssText = style;
  if (texte !== undefined) e.textContent = texte;
  return e;
}

/** Retire l'émoji de tête des anciens messages : l'icône du modal le remplace. */
const nettoyer = (message: unknown) => String(message ?? "").replace(/^(?:\s|❌|⚠|✅|🕓|ℹ|\uFE0F)+/, "").trim();

function ouvrir(
  type: "alerte" | "confirmation" | "saisie",
  messageBrut: unknown,
  o: OptionsSaisie & { titre: string; ton: Ton },
): Promise<string | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resoudre) => {
    const c = COULEURS[o.ton];
    const precedent = document.activeElement as HTMLElement | null;
    const boite = creer(
      "dialog",
      "position:fixed;inset:0;margin:auto;width:min(440px,calc(100vw - 32px));height:fit-content;max-height:calc(100vh - 32px);overflow:auto;padding:24px;border:0;border-radius:20px;background:#fff;color:#0F172A;box-shadow:0 24px 60px rgba(15,23,42,.28);font-family:inherit;pointer-events:auto;box-sizing:border-box;text-align:left",
    );
    boite.setAttribute("data-boite-dialogue", "");
    boite.setAttribute("role", type === "alerte" ? "alertdialog" : "dialog");
    const voile = creer("style", "", "dialog[data-boite-dialogue]::backdrop{background:rgba(15,23,42,.45);backdrop-filter:blur(2px)}dialog[data-boite-dialogue] button:focus-visible,dialog[data-boite-dialogue] textarea:focus{outline:2px solid #006A8C;outline-offset:2px}");

    const haut = creer("div", "display:flex;gap:14px;align-items:flex-start");
    const rond = creer("div", `flex:none;width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;background:${c.fond}`);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({ width: "24", height: "24", viewBox: "0 0 24 24", fill: "none", stroke: c.trait, "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    const trace = document.createElementNS("http://www.w3.org/2000/svg", "path");
    trace.setAttribute("d", c.icone);
    svg.appendChild(trace);
    rond.appendChild(svg);

    const corps = creer("div", "min-width:0;flex:1");
    corps.appendChild(creer("p", "margin:0;font-size:17px;line-height:1.35;font-weight:800;color:#0F172A", o.titre));
    corps.appendChild(creer("p", "margin:6px 0 0;font-size:14px;line-height:1.55;color:#475569;white-space:pre-line;overflow-wrap:anywhere", nettoyer(messageBrut)));
    if (o.detail) corps.appendChild(creer("p", "margin:12px 0 0;padding:10px 14px;border-radius:12px;background:#F1F7FA;border:1px solid #D5E6EE;font-size:15px;font-weight:700;color:#004E68;overflow-wrap:anywhere", o.detail));
    boite.setAttribute("aria-label", o.titre);

    let champ: HTMLTextAreaElement | null = null;
    if (type === "saisie") {
      champ = creer("textarea", "display:block;width:100%;box-sizing:border-box;margin:14px 0 0;padding:10px 12px;border:1px solid #CBD5E1;border-radius:12px;background:#fff;color:#0F172A;font:inherit;font-size:14px;resize:vertical");
      champ.rows = 2;
      champ.value = o.valeur ?? "";
      champ.setAttribute("aria-label", nettoyer(messageBrut));
      corps.appendChild(champ);
    }
    haut.append(rond, corps);

    const bas = creer("div", "display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:22px");
    const styleBouton = "min-height:42px;padding:0 20px;border-radius:12px;font:inherit;font-size:14px;font-weight:700;cursor:pointer;";
    const valider = creer("button", `${styleBouton}border:1px solid ${c.bouton};background:${c.bouton};color:#fff`, o.oui ?? (type === "alerte" ? "Compris" : "Confirmer"));
    valider.type = "button";
    if (type !== "alerte") {
      const annuler = creer("button", `${styleBouton}border:1px solid #CBD5E1;background:#fff;color:#334155`, o.non ?? "Annuler");
      annuler.type = "button";
      annuler.onclick = () => fermer(null);
      bas.appendChild(annuler);
    }
    bas.appendChild(valider);
    boite.append(voile, haut, bas);

    let fini = false;
    const fermer = (reponse: string | null) => {
      if (fini) return;
      fini = true;
      window.removeEventListener("keydown", clavier, true);
      boite.close();
      boite.remove();
      if (precedent?.isConnected) precedent.focus?.();
      resoudre(reponse);
    };
    const accepter = () => fermer(champ ? champ.value : "");
    // Échap et Entrée ne doivent agir que sur ce message, pas sur la fenêtre du dessous.
    const clavier = (e: KeyboardEvent) => {
      const ouvertes = document.querySelectorAll("dialog[data-boite-dialogue]");
      if (ouvertes[ouvertes.length - 1] !== boite) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        fermer(null);
      } else if (e.key === "Enter" && !e.shiftKey && e.target === champ && champ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!valider.disabled) accepter();
      }
    };
    window.addEventListener("keydown", clavier, true);
    boite.addEventListener("cancel", (e) => {
      e.preventDefault();
      fermer(null);
    });
    // Une fenêtre déjà ouverte dessous ne doit ni se fermer ni reprendre le curseur.
    for (const ev of ["focusin", "focusout", "pointerdown", "mousedown", "touchstart", "click", "keydown"]) {
      boite.addEventListener(ev, (e) => e.stopPropagation());
    }
    valider.onclick = accepter;
    if (champ && o.obligatoire) {
      const suivre = () => {
        valider.disabled = !champ!.value.trim();
        valider.style.opacity = valider.disabled ? "0.5" : "1";
        valider.style.cursor = valider.disabled ? "not-allowed" : "pointer";
      };
      champ.addEventListener("input", suivre);
      suivre();
    }

    precedent?.blur?.();
    document.body.appendChild(boite);
    boite.showModal();
    if (champ) {
      champ.focus();
      champ.select();
    } else valider.focus();
  });
}

const tonDe = (message: unknown): Ton => {
  const m = String(message ?? "");
  if (/❌|erreur|échec|échoué|impossible|refusé/i.test(m)) return "erreur";
  if (/✅|enregistrée?\.|réussi/i.test(m)) return "succes";
  return "attention";
};

/** Remplace alert(). */
export async function alerteModale(message: unknown, o: OptionsBoite = {}): Promise<void> {
  const ton = o.ton ?? tonDe(message);
  const titre = ton === "erreur" ? "Action impossible" : ton === "succes" ? "C'est fait" : ton === "info" ? "Information" : "À vérifier";
  await ouvrir("alerte", message, { titre, ...o, ton });
}

/** Remplace confirm() : vrai si l'utilisateur confirme. */
export async function confirmerModale(message: unknown, o: OptionsBoite = {}): Promise<boolean> {
  const ton = o.ton ?? (/supprimer|définitivement|retirer|quitter/i.test(String(message)) ? "erreur" : "attention");
  return (await ouvrir("confirmation", message, { titre: "Confirmation", ...o, ton })) !== null;
}

/** Remplace prompt() : le texte saisi, ou null si l'utilisateur annule. */
export function demanderModale(message: unknown, o: OptionsSaisie = {}): Promise<string | null> {
  return ouvrir("saisie", message, { titre: "Information à saisir", ...o, ton: o.ton ?? "info" });
}
