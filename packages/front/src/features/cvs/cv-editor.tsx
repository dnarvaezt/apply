import type { CvDoc, CvMeta } from "@apply/shared";
import {
  Copy,
  Eye,
  FileDown,
  FileText,
  Loader2,
  Maximize,
  Pencil,
  Save,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CvPreview } from "@/components/cv-preview";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, download } from "@/lib/api";
import { useLoad } from "@/lib/use-load";

/** Abre un CV: lo edita en Markdown, lo previsualiza y lo exporta. */
export function CvEditor({
  cvId,
  onSaved,
  onDeleted,
}: {
  cvId: string;
  onSaved?: (cv: CvMeta) => void;
  onDeleted: () => void;
}) {
  const fetcher = useCallback(() => api.cvs.get(cvId), [cvId]);
  const { load, reload } = useLoad(fetcher);
  if (load.state === "loading") return <LoadingBlock label="Abriendo el CV…" />;
  if (load.state === "error") {
    return (
      <LoadFailure
        title="No se pudo abrir el CV"
        message={load.message}
        onRetry={() => void reload()}
      />
    );
  }
  return <CvDocEditor key={load.data.id} doc={load.data} onSaved={onSaved} onDeleted={onDeleted} />;
}

function CvDocEditor({
  doc,
  onSaved,
  onDeleted,
}: {
  doc: CvDoc;
  onSaved?: (cv: CvMeta) => void;
  onDeleted: () => void;
}) {
  const [cv, setCv] = useState(doc);
  const [markdown, setMarkdown] = useState(doc.markdown);
  const [title, setTitle] = useState(doc.title);
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<"edit" | "preview">("preview");
  const previewRef = useRef<HTMLDivElement>(null);

  const dirty = markdown !== cv.markdown || title !== cv.title;

  async function save(): Promise<CvDoc | null> {
    try {
      const updated = await api.cvs.save(cv.id, markdown, title);
      setCv(updated);
      onSaved?.(updated);
      return updated;
    } catch (e) {
      toast.error((e as Error).message);
      return null;
    }
  }

  async function exportPdf() {
    setExporting(true);
    try {
      if (dirty) await save();
      await download(api.cvs.pdfUrl(cv.id), `${cv.id}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  function showFullscreen() {
    previewRef.current?.requestFullscreen().catch((e: Error) => toast.error(e.message));
  }

  async function remove() {
    try {
      await api.cvs.remove(cv.id);
      onDeleted();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        if (dirty) void save().then((d) => d && toast.success("Guardado"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex min-w-0 flex-col gap-3" data-id="cv-editor">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center" data-id="cv-editor__header">
        <Input
          className="sm:max-w-sm"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Título del CV"
        />
        <div className="flex items-center gap-2">
          {dirty && <Badge variant="warning-light">sin guardar</Badge>}
          <Button
            variant="outline"
            size="sm"
            onClick={() => save().then((d) => d && toast.success("Guardado"))}
            disabled={!dirty}
          >
            <Save /> Guardar
          </Button>
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label="Eliminar CV">
                <Trash2 />
              </Button>
            }
            title={`¿Eliminar "${cv.title}"?`}
            description="Se borran el CV y su mensaje de correo. No se puede deshacer."
            confirmLabel="Eliminar"
            onConfirm={() => void remove()}
          />
        </div>
      </div>

      <Tabs value={view} onValueChange={(next) => setView(next === "edit" ? "edit" : "preview")}>
        <div
          className="flex flex-wrap items-center justify-between gap-2"
          data-id="cv-editor__toolbar"
        >
          <TabsList>
            <TabsTrigger value="edit">
              <Pencil aria-hidden="true" />
              Editar
            </TabsTrigger>
            <TabsTrigger value="preview">
              <Eye aria-hidden="true" />
              Vista previa
            </TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-1" data-id="cv-editor__export">
            {view === "preview" && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={showFullscreen}
                aria-label="Pantalla completa"
              >
                <Maximize />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                navigator.clipboard
                  .writeText(markdown)
                  .then(() => toast.success("Markdown copiado"))
              }
              aria-label="Copiar Markdown"
            >
              <Copy /> Copiar
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                download(new Blob([markdown], { type: "text/markdown" }), `${cv.id}.md`)
              }
              aria-label="Descargar Markdown"
            >
              <FileText /> .md
            </Button>
            <Button size="sm" onClick={exportPdf} disabled={exporting}>
              {exporting ? <Loader2 className="animate-spin" /> : <FileDown />} PDF
            </Button>
          </div>
        </div>
        <TabsContent value="edit">
          <Textarea
            className="min-h-[60vh] resize-y font-mono text-[13px] leading-relaxed"
            aria-label="Markdown del CV"
            value={markdown}
            onChange={(e) => setMarkdown(e.target.value)}
            spellCheck
          />
        </TabsContent>
        <TabsContent value="preview">
          <div
            ref={previewRef}
            data-id="cv-preview-frame"
            className="max-h-[75vh] min-h-[40vh] overflow-auto rounded-xl border bg-muted/40 p-2 sm:p-6 [&:fullscreen]:max-h-none [&:fullscreen]:rounded-none [&:fullscreen]:border-0 [&:fullscreen]:bg-muted"
          >
            <CvPreview markdown={markdown} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
