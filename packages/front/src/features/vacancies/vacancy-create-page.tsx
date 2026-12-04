import { VACANCY_MODALITIES, type Vacancy, type VacancyModality } from "@apply/shared";
import { AlertCircle, ArrowLeft, ExternalLink, Loader2, Save, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelectOption } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/features/applications/select-field";
import { ApiError, api } from "@/lib/api";
import type { CreateVacancyInput } from "@/lib/api/vacancies";
import { readImageFile } from "./image-file";
import { PosterFields } from "./poster-fields";
import { EMPTY_POSTER_FORM, type PosterFormValues, toCreateFields } from "./poster-form";
import {
  canSubmitSource,
  EMPTY_MANUAL_INPUT,
  findAdvisoryDuplicate,
  type ManualVacancyInput,
  MODALITY_LABEL,
  type SourceInput,
  type SourceMode,
} from "./vacancy-form";

async function toSource(mode: SourceMode, input: SourceInput): Promise<CreateVacancyInput> {
  switch (mode) {
    case "text":
      return { text: input.text };
    case "url":
      return { url: input.url };
    case "browser":
      return { url: input.url, browser: true };
    case "image":
      if (!input.image) throw new Error("Elige una imagen");
      return { image: await readImageFile(input.image) };
    case "manual":
      return {
        mode: "manual",
        title: input.manual.title.trim(),
        company: input.manual.company.trim(),
        location: input.manual.location.trim() || null,
        seniority: input.manual.seniority.trim() || null,
        salary: input.manual.salary.trim() || null,
        modality: input.manual.modality || null,
        sourceUrl: input.manual.sourceUrl.trim() || null,
        summary: input.manual.summary.trim(),
      };
  }
}

/** Alta de una vacante desde texto, URL, Chrome, imagen o registro manual sin IA (#111). */
export function VacancyCreatePage({ onCreated }: { onCreated: (vacancy: Vacancy) => void }) {
  const [mode, setMode] = useState<SourceMode>("text");
  const [input, setInput] = useState<SourceInput>({
    text: "",
    url: "",
    image: null,
    manual: EMPTY_MANUAL_INPUT,
  });
  const [poster, setPoster] = useState<PosterFormValues>(EMPTY_POSTER_FORM);
  const [adding, setAdding] = useState(false);
  const [existingVacancies, setExistingVacancies] = useState<Vacancy[]>([]);
  const [conflict, setConflict] = useState<{ message: string; existingVacancyId: string } | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    api.vacancies
      .list({ archived: "active" })
      .then((list) => {
        if (active) setExistingVacancies(list);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const set = (change: Partial<SourceInput>) => {
    setInput((prev) => ({ ...prev, ...change }));
    setConflict(null);
  };

  const setManual = (change: Partial<ManualVacancyInput>) => {
    setInput((prev) => ({ ...prev, manual: { ...prev.manual, ...change } }));
    setConflict(null);
  };

  const advisory = findAdvisoryDuplicate(
    existingVacancies,
    mode === "manual"
      ? {
          url: input.manual.sourceUrl,
          company: input.manual.company,
          title: input.manual.title,
        }
      : mode === "url" || mode === "browser"
        ? { url: input.url }
        : {},
  );

  async function add() {
    setAdding(true);
    setConflict(null);
    try {
      const v = await api.vacancies.create({
        ...(await toSource(mode, input)),
        ...toCreateFields(poster),
      });
      toast.success(
        mode === "manual" ? `Vacante registrada: ${v.title}` : `Vacante analizada: ${v.title}`,
      );
      onCreated(v);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.existingVacancyId) {
        setConflict({ message: e.message, existingVacancyId: e.existingVacancyId });
      } else {
        toast.error((e as Error).message);
      }
      setAdding(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4" data-id="vacancy-create">
      <Link
        href="/vacancies"
        className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}
      >
        <ArrowLeft /> Vacantes
      </Link>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Nueva vacante</CardTitle>
          <CardDescription>
            Analiza la vacante con Claude o regístrala manualmente con salario, modalidad y URL.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Tabs
            value={mode}
            onValueChange={(v) => {
              setMode(v as SourceMode);
              setConflict(null);
            }}
          >
            <TabsList className="grid w-full grid-cols-2 group-data-horizontal/tabs:h-auto sm:grid-cols-5">
              <TabsTrigger value="text">Pegar texto</TabsTrigger>
              <TabsTrigger value="url">Desde URL</TabsTrigger>
              <TabsTrigger value="image">Desde imagen</TabsTrigger>
              <TabsTrigger value="browser">Con Chrome</TabsTrigger>
              <TabsTrigger value="manual">Registro manual</TabsTrigger>
            </TabsList>
            <TabsContent value="text" className="pt-2">
              <Textarea
                aria-label="Texto de la vacante"
                className="h-56 text-sm"
                placeholder="Pega aquí la descripción completa de la vacante…"
                value={input.text}
                onChange={(e) => set({ text: e.target.value })}
              />
            </TabsContent>
            <TabsContent value="url" className="flex flex-col gap-1 pt-2">
              <Label htmlFor="vacancy-url">URL de la vacante</Label>
              <Input
                id="vacancy-url"
                type="url"
                placeholder="https://empresa.com/careers/…"
                value={input.url}
                onChange={(e) => set({ url: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Sitios con login (p. ej. LinkedIn) suelen bloquear la descarga: en ese caso usa "Con
                Chrome" o pega el texto.
              </p>
            </TabsContent>
            <TabsContent value="browser" className="flex flex-col gap-1 pt-2">
              <Label htmlFor="vacancy-browser-url">URL de la vacante</Label>
              <Input
                id="vacancy-browser-url"
                type="url"
                placeholder="https://www.linkedin.com/jobs/view/…"
                value={input.url}
                onChange={(e) => set({ url: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Claude abre la página en una pestaña de tu Chrome, con tu sesión, y la lee como la
                verías tú. Requiere activar chrome://inspect/#remote-debugging. Tarda más que "Desde
                URL".
              </p>
            </TabsContent>
            <TabsContent value="image" className="flex flex-col gap-1 pt-2">
              <Label htmlFor="vacancy-image">Captura de la vacante</Label>
              <Input
                id="vacancy-image"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => set({ image: e.target.files?.[0] ?? null })}
              />
              <p className="text-xs text-muted-foreground">
                PNG, JPEG o WebP de hasta 5 MB. Claude transcribe el texto de la imagen.
              </p>
            </TabsContent>
            <TabsContent value="manual" className="flex flex-col gap-3 pt-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="manual-title">Título *</Label>
                  <Input
                    id="manual-title"
                    maxLength={200}
                    placeholder="Ej. Staff Backend Engineer"
                    value={input.manual.title}
                    onChange={(e) => setManual({ title: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="manual-company">Empresa</Label>
                  <Input
                    id="manual-company"
                    maxLength={200}
                    placeholder="Opcional"
                    value={input.manual.company}
                    onChange={(e) => setManual({ company: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="manual-location">Ubicación</Label>
                  <Input
                    id="manual-location"
                    maxLength={200}
                    placeholder="Ej. Bogotá / LATAM"
                    value={input.manual.location}
                    onChange={(e) => setManual({ location: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="manual-seniority">Seniority</Label>
                  <Input
                    id="manual-seniority"
                    maxLength={200}
                    placeholder="Ej. Senior"
                    value={input.manual.seniority}
                    onChange={(e) => setManual({ seniority: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="manual-salary">Salario</Label>
                  <Input
                    id="manual-salary"
                    maxLength={200}
                    placeholder="Ej. USD 6k - 7k"
                    value={input.manual.salary}
                    onChange={(e) => setManual({ salary: e.target.value })}
                  />
                </div>
                <SelectField
                  id="manual-modality"
                  label="Modalidad"
                  value={input.manual.modality}
                  onChange={(next) => setManual({ modality: next as VacancyModality | "" })}
                >
                  <NativeSelectOption value="">Sin especificar</NativeSelectOption>
                  {VACANCY_MODALITIES.map((m) => (
                    <NativeSelectOption key={m} value={m}>
                      {MODALITY_LABEL[m]}
                    </NativeSelectOption>
                  ))}
                </SelectField>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="manual-source-url">URL original</Label>
                <Input
                  id="manual-source-url"
                  type="url"
                  maxLength={500}
                  placeholder="https://empresa.com/jobs/123"
                  value={input.manual.sourceUrl}
                  onChange={(e) => setManual({ sourceUrl: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="manual-summary">Resumen</Label>
                <Textarea
                  id="manual-summary"
                  rows={3}
                  maxLength={4000}
                  placeholder="Resumen o notas principales de la vacante…"
                  value={input.manual.summary}
                  onChange={(e) => setManual({ summary: e.target.value })}
                />
              </div>
            </TabsContent>
          </Tabs>

          {advisory && (
            <Alert data-id="vacancy-create__duplicate-advisory">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>Posible duplicado detectado</AlertTitle>
              <AlertDescription className="flex flex-col gap-2">
                <span>
                  {advisory.reason === "url"
                    ? `Ya existe una vacante activa con la misma URL: "${advisory.vacancy.title}".`
                    : `Ya existe una vacante activa con el mismo título y empresa: "${advisory.vacancy.title}".`}
                </span>
                <Link
                  href={`/vacancies/${encodeURIComponent(advisory.vacancy.id)}`}
                  className="inline-flex items-center gap-1 underline underline-offset-2"
                >
                  Ver vacante existente <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              </AlertDescription>
            </Alert>
          )}

          {conflict && (
            <Alert variant="destructive" data-id="vacancy-create__conflict">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>Vacante duplicada</AlertTitle>
              <AlertDescription className="flex flex-col gap-2">
                <span>{conflict.message}</span>
                <Link
                  href={`/vacancies/${encodeURIComponent(conflict.existingVacancyId)}`}
                  className="inline-flex items-center gap-1 underline underline-offset-2"
                >
                  Abrir vacante existente <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              </AlertDescription>
            </Alert>
          )}

          <details className="rounded-lg border px-3 py-2 text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              Quién la publicó y cuándo (opcional)
            </summary>
            <div className="pt-3">
              <PosterFields idPrefix="new" values={poster} onChange={setPoster} />
            </div>
          </details>
          <Button
            className="self-end"
            onClick={add}
            disabled={adding || !canSubmitSource(mode, input)}
          >
            {adding ? (
              <Loader2 className="animate-spin" />
            ) : mode === "manual" ? (
              <Save />
            ) : (
              <Sparkles />
            )}
            {adding
              ? mode === "manual"
                ? "Guardando…"
                : "Analizando…"
              : mode === "manual"
                ? "Guardar vacante"
                : "Analizar vacante"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
