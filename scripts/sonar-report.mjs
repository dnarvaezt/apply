import { readFileSync } from "node:fs"

const PROPERTIES_PATH = "sonar-project.properties"
const SEVERITY_ORDER = { BLOCKER: 0, CRITICAL: 1, MAJOR: 2, MINOR: 3, INFO: 4 }
const TOKEN = process.env.SONAR_TOKEN

function readProperties(path) {
  const properties = {}
  let pending = ""

  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = `${pending}${raw.trim()}`
    if (line.endsWith("\\")) {
      pending = line.slice(0, -1)
      continue
    }

    pending = ""
    if (!line || line.startsWith("#")) {
      continue
    }

    const separator = line.indexOf("=")
    if (separator === -1) {
      continue
    }

    properties[line.slice(0, separator).trim()] = line.slice(separator + 1).trim()
  }

  return properties
}

function formatLocation(issue) {
  const path = issue.component.split(":", 2)[1]
  return issue.line ? `${path}:${issue.line}` : path
}

function printMeasure(label, value, suffix = "") {
  console.log(`  ${label}: ${value ?? "sin dato"}${value == null ? "" : suffix}`)
}

const properties = readProperties(PROPERTIES_PATH)
const host = properties["sonar.host.url"] ?? "http://localhost:9000"
const projectKey = properties["sonar.projectKey"]

if (!TOKEN) {
  console.error("SONAR_TOKEN no está definido. Agrégalo a .env (ver .env.example).")
  process.exit(1)
}

async function getJson(path) {
  const response = await fetch(`${host}${path}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })

  if (!response.ok) {
    throw new Error(`${path} respondió ${response.status}: ${await response.text()}`)
  }

  return response.json()
}

async function fetchIssues() {
  const issues = []

  for (let page = 1; ; page += 1) {
    const data = await getJson(
      `/api/issues/search?componentKeys=${encodeURIComponent(projectKey)}&resolved=false&ps=100&p=${page}&s=SEVERITY&asc=false`,
    )
    issues.push(...data.issues)

    if (issues.length >= data.total || data.issues.length === 0) {
      return issues
    }
  }
}

const [gate, measures, issues] = await Promise.all([
  getJson(`/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`),
  getJson(
    `/api/measures/component?component=${encodeURIComponent(projectKey)}&metricKeys=coverage,duplicated_lines_density,bugs,vulnerabilities,code_smells,security_hotspots`,
  ),
  fetchIssues(),
])

const measureByKey = Object.fromEntries(
  measures.component.measures.map((measure) => [measure.metric, measure.value]),
)

console.log(`Quality Gate: ${gate.projectStatus.status}`)

for (const condition of gate.projectStatus.conditions ?? []) {
  const mark = condition.status === "OK" ? "✓" : "✗"
  console.log(
    `  ${mark} ${condition.metricKey}: ${condition.actualValue} (umbral ${condition.errorThreshold})`,
  )
}

console.log("\nMétricas")
printMeasure("Cobertura", measureByKey.coverage, "%")
printMeasure("Duplicación", measureByKey.duplicated_lines_density, "%")
printMeasure("Bugs", measureByKey.bugs)
printMeasure("Vulnerabilidades", measureByKey.vulnerabilities)
printMeasure("Code smells", measureByKey.code_smells)
printMeasure("Hotspots", measureByKey.security_hotspots)

if (issues.length === 0) {
  console.log("\nSin hallazgos abiertos.")
} else {
  console.log(`\nHallazgos abiertos: ${issues.length}`)

  const sorted = [...issues].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
  )

  for (const issue of sorted) {
    console.log(`\n[${issue.severity}] ${issue.type} ${issue.rule}`)
    console.log(`  ${formatLocation(issue)}`)
    console.log(`  ${issue.message}`)
  }
}
