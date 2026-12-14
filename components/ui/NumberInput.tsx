"use client";

import { forwardRef, useState, type InputHTMLAttributes } from "react";

// Champ numérique qu'on peut vider pour retaper une valeur (14/12).
// Avec un <input type="number"> contrôlé classique, effacer le champ faisait
// réafficher aussitôt « 0 » (le parent convertit "" en 0), impossible alors
// de taper « 15 » proprement. Ici on garde le texte tapé tant qu'il
// correspond à la valeur du parent ("" ↔ 0, "1," ↔ 1…) ; en quittant le
// champ, on réaffiche la valeur réelle. Même API qu'un <input>.
export const NumberInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function NumberInput({ value, onChange, onBlur, onFocus, type, ...rest }, ref) {
    const [texte, setTexte] = useState<string | null>(null);
    const externe = value == null ? "" : String(value);
    const affiche =
      texte !== null && (texte === "" || texte === "-" || Number(texte) === Number(externe)) ? texte : externe;
    return (
      <input
        {...rest}
        ref={ref}
        type={type ?? "number"}
        value={affiche}
        onFocus={(e) => {
          setTexte(e.target.value);
          onFocus?.(e);
        }}
        onChange={(e) => {
          setTexte(e.target.value);
          onChange?.(e);
        }}
        onBlur={(e) => {
          setTexte(null);
          onBlur?.(e);
        }}
      />
    );
  },
);
