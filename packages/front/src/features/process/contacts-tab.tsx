import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Card, CardContent } from "@/components/ui/card";
import { ContactsPanel } from "@/features/applications/contacts-panel";
import { useVacancyProcess } from "./use-vacancy-process";

/** Tab «Contactos» de la vacante (#92): las personas del proceso, aparte de su historial. */
export function ContactsTab({ vacancyId }: { vacancyId: string }) {
  const { load, reload, addContact, updateContact, markProcessStart } =
    useVacancyProcess(vacancyId);

  if (load.state === "loading")
    return <LoadingBlock label="Cargando los contactos…" className="h-40" />;
  if (load.state === "error") {
    return (
      <LoadFailure
        title="No se pudieron cargar los contactos"
        message={load.message}
        onRetry={() => void reload()}
      />
    );
  }

  return (
    <Card data-id="contacts-tab">
      <CardContent>
        <ContactsPanel
          contacts={load.data.process.contacts}
          onAdd={addContact}
          onUpdate={updateContact}
          onMarkProcessStart={markProcessStart}
        />
      </CardContent>
    </Card>
  );
}
