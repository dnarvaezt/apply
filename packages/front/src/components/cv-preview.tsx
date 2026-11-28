import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "@apply/shared/cv-theme.css";

/** Vista previa con el mismo CSS que se usa para el PDF, en proporción A4; en móvil, con márgenes cortos para que se lea. */
export function CvPreview({ markdown }: { markdown: string }) {
  return (
    <div className="mx-auto w-full max-w-[210mm] bg-white shadow-sm ring-1 ring-black/5">
      <article className="cv px-5 py-6 sm:min-h-[297mm] sm:px-[15mm] sm:py-[14mm]">
        <Markdown remarkPlugins={[remarkGfm]}>{markdown}</Markdown>
      </article>
    </div>
  );
}
