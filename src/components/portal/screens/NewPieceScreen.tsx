"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { releaseCapturedMedia, type CapturedMedia } from "@/lib/media-client";
import { emptyPieceForm, readPieceForm, type PieceFormErrors } from "@/lib/portal";
import MediaCapture, { CapturedTile } from "../MediaCapture";
import PieceForm from "../PieceForm";
import { usePortal } from "../PortalShell";
import { useUploads } from "../UploadProvider";
import { ERROR_TEXT, PageHeader } from "../ui";

/** Scan a piece: capture first (that is what the phone is in hand for), then a name, then save. */
export default function NewPieceScreen() {
  const { supabase } = usePortal();
  const uploads = useUploads();
  const router = useRouter();
  const [captured, setCaptured] = useState<CapturedMedia[]>([]);
  const [values, setValues] = useState(emptyPieceForm);
  const [errors, setErrors] = useState<PieceFormErrors>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  // Captures that were never saved free their previews when the screen closes; saved ones belong to the upload queue.
  const unsaved = useRef<CapturedMedia[]>([]);
  unsaved.current = captured;
  useEffect(() => () => unsaved.current.forEach(releaseCapturedMedia), []);

  function remove(id: string) {
    setCaptured((current) => {
      current.filter((media) => media.id === id).forEach(releaseCapturedMedia);
      return current.filter((media) => media.id !== id);
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const outcome = readPieceForm(values);
    if (!outcome.ok) {
      setErrors(outcome.errors);
      const first = Object.keys(outcome.errors)[0];
      document.getElementById(`piece-${first}`)?.focus();
      return;
    }
    setErrors({});
    setProblem("");
    setSaving(true);
    const { data: piece, error } = await supabase.from("pieces").insert(outcome.details).select().single();
    if (error || !piece) {
      setSaving(false);
      setProblem(`The piece was not saved. ${error?.message ?? ""}`.trim());
      return;
    }
    // The queue owns the files from here; uploading carries on while the piece's page opens.
    uploads.enqueue(piece.id, captured);
    unsaved.current = [];
    setCaptured([]);
    router.push(`/portal/pieces/${piece.id}`);
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <PageHeader title="Scan a piece" />

      <section aria-labelledby="scan-capture" className="mb-10">
        <h2 id="scan-capture" className="mb-4 text-heading">
          1. Video and photos
        </h2>
        <MediaCapture onCapture={(media) => setCaptured((current) => [...current, ...media])} />
        {captured.length > 0 && (
          <ul aria-label="Captured" className="mt-5 grid gap-3 sm:grid-cols-2">
            {captured.map((media) => (
              <CapturedTile key={media.id} media={media} onRemove={() => remove(media.id)} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="scan-details" className="mb-8 max-w-3xl">
        <h2 id="scan-details" className="mb-4 text-heading">
          2. Details
        </h2>
        <PieceForm values={values} errors={errors} onChange={setValues} />
      </section>

      {problem && (
        <p role="alert" className={`mb-4 ${ERROR_TEXT}`}>
          {problem}
        </p>
      )}
      <button type="submit" aria-disabled={saving || undefined} className="btn btn-primary w-full aria-disabled:cursor-wait sm:w-auto">
        {saving ? "Saving…" : captured.length > 0 ? `Save piece and upload ${captured.length} ${captured.length === 1 ? "file" : "files"}` : "Save piece"}
      </button>
    </form>
  );
}
