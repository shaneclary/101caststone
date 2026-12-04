"use client";

import { collections, productEntries, stoneColors, textureFinishes, type CollectionKey } from "@/data/products";
import type { PieceFormErrors, PieceFormValues } from "@/lib/portal";
import { CONTROL, CONTROL_INVALID, ERROR_TEXT, HELP, LABEL } from "./ui";

// The four catalogue collections, plus one for work that belongs to none of them.
const CATEGORIES = [...Object.values(collections).map((collection) => collection.title), "Custom"];
const COLLECTION_KEYS = Object.keys(collections) as CollectionKey[];

/** The details of a piece. Only the name is required, so a piece can be saved from the yard in seconds and filled in later. */
export default function PieceForm({
  values,
  errors,
  onChange,
}: {
  values: PieceFormValues;
  errors: PieceFormErrors;
  onChange: (values: PieceFormValues) => void;
}) {
  const set = (field: keyof PieceFormValues, value: string) => onChange({ ...values, [field]: value });

  // Choosing a catalogue design fills in what follows from it, unless something is already there.
  function chooseDesign(slug: string) {
    const entry = productEntries.find((candidate) => candidate.slug === slug);
    onChange({
      ...values,
      product_slug: slug,
      name: values.name.trim() || !entry ? values.name : entry.product.name,
      category: values.category || !entry ? values.category : entry.collection.title,
    });
  }

  const props = (field: keyof PieceFormValues, helpId?: string) => ({
    id: `piece-${field}`,
    value: values[field],
    "aria-invalid": errors[field] ? (true as const) : undefined,
    "aria-describedby": [helpId, errors[field] ? `piece-${field}-error` : undefined].filter(Boolean).join(" ") || undefined,
    className: `${CONTROL} ${errors[field] ? CONTROL_INVALID : ""}`.trim(),
  });
  const problem = (field: keyof PieceFormValues) =>
    errors[field] ? (
      <p id={`piece-${field}-error`} className={`mt-2 ${ERROR_TEXT}`}>
        {errors[field]}
      </p>
    ) : null;

  return (
    <div className="grid gap-x-5 gap-y-6 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <label htmlFor="piece-product_slug" className={LABEL}>
          Catalogue design
        </label>
        <p id="piece-design-help" className={HELP}>
          If this piece is one of the designs on the website. Leave blank for custom work.
        </p>
        <select {...props("product_slug", "piece-design-help")} onChange={(event) => chooseDesign(event.target.value)}>
          <option value="">Not a catalogue design</option>
          {COLLECTION_KEYS.map((key) => (
            <optgroup key={key} label={collections[key].title}>
              {productEntries
                .filter((entry) => entry.collectionKey === key)
                .map((entry) => (
                  <option key={entry.slug} value={entry.slug}>
                    {entry.product.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        {problem("product_slug")}
      </div>

      <div className="sm:col-span-2">
        <label htmlFor="piece-name" className={LABEL}>
          Name
          <span aria-hidden="true" className="text-sienna-700">
            {" *"}
          </span>
        </label>
        <input type="text" required autoComplete="off" {...props("name")} onChange={(event) => set("name", event.target.value)} />
        {problem("name")}
      </div>

      <div>
        <label htmlFor="piece-category" className={LABEL}>
          Collection
        </label>
        <select {...props("category")} onChange={(event) => set("category", event.target.value)}>
          <option value="">Select…</option>
          {CATEGORIES.map((category) => (
            <option key={category}>{category}</option>
          ))}
          {/* A value saved before the list changed stays selectable. */}
          {values.category && !CATEGORIES.includes(values.category) && <option>{values.category}</option>}
        </select>
        {problem("category")}
      </div>

      <div>
        <label htmlFor="piece-location" className={LABEL}>
          Where it is
        </label>
        <input type="text" autoComplete="off" placeholder="Showroom, yard, shop…" {...props("location")} onChange={(event) => set("location", event.target.value)} />
        {problem("location")}
      </div>

      <fieldset className="sm:col-span-2">
        <legend className={LABEL}>Size in inches</legend>
        <div className="grid grid-cols-3 gap-x-4">
          {(
            [
              ["width", "Width"],
              ["height", "Height"],
              ["depth", "Depth"],
            ] as const
          ).map(([field, label]) => (
            <div key={field}>
              <label htmlFor={`piece-${field}`} className="mt-3 block text-caption text-clay">
                {label}
              </label>
              <input type="text" inputMode="decimal" autoComplete="off" {...props(field)} onChange={(event) => set(field, event.target.value)} />
              {problem(field)}
            </div>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor="piece-color" className={LABEL}>
          Color
        </label>
        <input type="text" autoComplete="off" list="piece-colors" {...props("color")} onChange={(event) => set("color", event.target.value)} />
        <datalist id="piece-colors">
          {stoneColors.map((color) => (
            <option key={color.name} value={color.name} />
          ))}
        </datalist>
        {problem("color")}
      </div>

      <div>
        <label htmlFor="piece-texture" className={LABEL}>
          Texture
        </label>
        <select {...props("texture")} onChange={(event) => set("texture", event.target.value)}>
          <option value="">Select…</option>
          {textureFinishes.map((texture) => (
            <option key={texture.name}>{texture.name}</option>
          ))}
          {values.texture && !textureFinishes.some((texture) => texture.name === values.texture) && <option>{values.texture}</option>}
        </select>
        {problem("texture")}
      </div>

      <div className="sm:col-span-2">
        <label htmlFor="piece-notes" className={LABEL}>
          Notes
        </label>
        <textarea rows={4} {...props("notes")} onChange={(event) => set("notes", event.target.value)} />
        {problem("notes")}
      </div>
    </div>
  );
}
