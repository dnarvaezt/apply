import type { Vacancy } from "@apply/shared"

type Language = Vacancy["language"]

const NAMED: Record<Language, string> = { es: "Hola", en: "Hi" }
const GENERIC: Record<Language, string> = { es: "Hola,", en: "Hello," }

/** Saludo determinista: el modelo no lo escribe, así nunca inventa ni cambia el nombre del poster. */
export function greeting(language: Language, posterName: string | null): string {
  const firstName = posterName?.trim().split(/\s/)[0]
  return firstName ? `${NAMED[language]} ${firstName},` : GENERIC[language]
}

export function composeBody(language: Language, posterName: string | null, body: string): string {
  return `${greeting(language, posterName)}\n\n${body.trim()}`
}

const LOCAL_CHAR = /[\w.%+-]/
const DOMAIN_CHAR = /[a-z0-9.-]/i
const DOMAIN_LABEL = /^[a-z0-9-]+$/i
const TLD_LABEL = /^[a-z]{2,}$/i

function extractValidDomain(text: string, start: number): string | null {
  let end = start
  while (end < text.length && DOMAIN_CHAR.test(text[end] ?? "")) end += 1
  const parts = text.slice(start, end).split(".")
  while (parts.length > 0 && parts.at(-1) === "") parts.pop()
  if (parts.length < 2) return null
  const tld = parts.at(-1) ?? ""
  if (!TLD_LABEL.test(tld)) return null
  if (!parts.slice(0, -1).every((label) => DOMAIN_LABEL.test(label))) return null
  return parts.join(".")
}

/** Primer email publicado en el texto de la vacante; `null` si no hay (C7). */
export function recipientFromText(text: string): string | null {
  let pos = 0
  while (pos < text.length) {
    const at = text.indexOf("@", pos)
    if (at === -1) return null
    let localStart = at
    while (localStart > 0 && LOCAL_CHAR.test(text[localStart - 1] ?? "")) localStart -= 1
    if (localStart < at) {
      const domain = extractValidDomain(text, at + 1)
      if (domain) return `${text.slice(localStart, at)}@${domain}`
    }
    pos = at + 1
  }
  return null
}

/**
 * `undefined`: el usuario no lo indicó y se toma de la vacante. Vacío o `null`: falta a propósito.
 * Lo demás ya llega validado como email.
 */
export function resolveRecipient(
  to: string | null | undefined,
  vacancyText: string,
): string | null {
  if (to === undefined) return recipientFromText(vacancyText)
  return to || null
}
