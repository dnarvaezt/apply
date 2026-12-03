CREATE TYPE "public"."vacancy_modality" AS ENUM('remote', 'hybrid', 'onsite');--> statement-breakpoint
ALTER TABLE "companies" DROP CONSTRAINT "companies_normalized_name_unique";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "profile_id" integer;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "sector" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
UPDATE "companies"
SET "normalized_name" = COALESCE(
  NULLIF(btrim("normalized_name"), ''),
  NULLIF(
    btrim(
      regexp_replace(
        regexp_replace(
          translate(
            lower("name"),
            'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ',
            'aaaaaaeeeeiiiiooooouuuuncyy'
          ),
          '[''’.]+',
          '',
          'g'
        ),
        '[^[:alnum:]]+',
        ' ',
        'g'
      )
    ),
    ''
  ),
  NULLIF(btrim(lower("name")), ''),
  'company-' || "id"::text
);--> statement-breakpoint
WITH "dups" AS (
  SELECT
    "id",
    MIN("id") OVER (PARTITION BY "normalized_name") AS "canonical_id"
  FROM "companies"
),
"best_website" AS (
  SELECT DISTINCT ON ("d"."canonical_id")
    "d"."canonical_id",
    "c"."website_url"
  FROM "dups" "d"
  JOIN "companies" "c" ON "c"."id" = "d"."id"
  WHERE NULLIF(btrim("c"."website_url"), '') IS NOT NULL
  ORDER BY "d"."canonical_id", "c"."id" ASC
)
UPDATE "companies" "target"
SET "website_url" = "bw"."website_url"
FROM "best_website" "bw"
WHERE "target"."id" = "bw"."canonical_id"
  AND NULLIF(btrim("target"."website_url"), '') IS NULL;--> statement-breakpoint
WITH "dups" AS (
  SELECT
    "id",
    MIN("id") OVER (PARTITION BY "normalized_name") AS "canonical_id"
  FROM "companies"
)
UPDATE "vacancies" "v"
SET "company_id" = "d"."canonical_id"
FROM "dups" "d"
WHERE "v"."company_id" = "d"."id" AND "d"."id" <> "d"."canonical_id";--> statement-breakpoint
WITH "dups" AS (
  SELECT
    "id",
    MIN("id") OVER (PARTITION BY "normalized_name") AS "canonical_id"
  FROM "companies"
)
UPDATE "contacts" "c"
SET "company_id" = "d"."canonical_id"
FROM "dups" "d"
WHERE "c"."company_id" = "d"."id" AND "d"."id" <> "d"."canonical_id";--> statement-breakpoint
WITH "dups" AS (
  SELECT
    "id",
    MIN("id") OVER (PARTITION BY "normalized_name") AS "canonical_id"
  FROM "companies"
)
DELETE FROM "companies" "c"
USING "dups" "d"
WHERE "c"."id" = "d"."id" AND "d"."id" <> "d"."canonical_id";--> statement-breakpoint
UPDATE "companies" "c"
SET "profile_id" = COALESCE(
  (
    SELECT MIN("ref"."profile_id")
    FROM (
      SELECT "profile_id" FROM "vacancies" WHERE "company_id" = "c"."id"
      UNION ALL
      SELECT "profile_id" FROM "contacts" WHERE "company_id" = "c"."id"
    ) "ref"
  ),
  (SELECT "id" FROM "profiles" WHERE "is_default" = true LIMIT 1)
)
WHERE "c"."profile_id" IS NULL;--> statement-breakpoint
DO $$
DECLARE
  rec RECORD;
  v_new_id integer;
BEGIN
  CREATE TEMP TABLE "_company_clone_map" (
    "source_company_id" integer NOT NULL,
    "profile_id" integer NOT NULL,
    "new_company_id" integer NOT NULL,
    PRIMARY KEY ("source_company_id", "profile_id")
  ) ON COMMIT DROP;

  FOR rec IN
    SELECT DISTINCT "refs"."company_id" AS "source_company_id", "refs"."profile_id"
    FROM (
      SELECT "company_id", "profile_id" FROM "vacancies" WHERE "company_id" IS NOT NULL
      UNION
      SELECT "company_id", "profile_id" FROM "contacts" WHERE "company_id" IS NOT NULL
    ) "refs"
    JOIN "companies" "c" ON "c"."id" = "refs"."company_id"
    WHERE "refs"."profile_id" <> "c"."profile_id"
    ORDER BY "refs"."company_id", "refs"."profile_id"
  LOOP
    INSERT INTO "companies" (
      "profile_id",
      "name",
      "normalized_name",
      "website_url",
      "sector",
      "location",
      "notes",
      "archived_at",
      "created_at"
    )
    SELECT
      rec."profile_id",
      "c"."name",
      "c"."normalized_name",
      "c"."website_url",
      "c"."sector",
      "c"."location",
      "c"."notes",
      "c"."archived_at",
      "c"."created_at"
    FROM "companies" "c"
    WHERE "c"."id" = rec."source_company_id"
    RETURNING "id" INTO v_new_id;

    INSERT INTO "_company_clone_map" ("source_company_id", "profile_id", "new_company_id")
    VALUES (rec."source_company_id", rec."profile_id", v_new_id);
  END LOOP;

  UPDATE "vacancies" "v"
  SET "company_id" = "m"."new_company_id"
  FROM "_company_clone_map" "m"
  WHERE "v"."company_id" = "m"."source_company_id"
    AND "v"."profile_id" = "m"."profile_id";

  UPDATE "contacts" "ct"
  SET "company_id" = "m"."new_company_id"
  FROM "_company_clone_map" "m"
  WHERE "ct"."company_id" = "m"."source_company_id"
    AND "ct"."profile_id" = "m"."profile_id";

  DROP TABLE IF EXISTS "_company_clone_map";
END $$;--> statement-breakpoint
ALTER TABLE "companies" ALTER COLUMN "profile_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ALTER COLUMN "normalized_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "companies_profile_id_idx" ON "companies" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "companies_profile_normalized_uq" ON "companies" USING btree ("profile_id","normalized_name");--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN "salary" text;--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN "modality" "vacancy_modality";--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
UPDATE "vacancies" SET "source_url" = NULL WHERE "source_url" IS NOT NULL AND btrim("source_url") = '';--> statement-breakpoint
WITH "ranked" AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "profile_id", "source_url"
      ORDER BY "created_at" DESC, "id" DESC
    ) AS "rn"
  FROM "vacancies"
  WHERE "source_url" IS NOT NULL AND "archived_at" IS NULL
)
UPDATE "vacancies" "v"
SET "archived_at" = now()
FROM "ranked" "r"
WHERE "v"."id" = "r"."id" AND "r"."rn" > 1;--> statement-breakpoint
CREATE INDEX "vacancies_archived_at_idx" ON "vacancies" USING btree ("archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vacancies_profile_source_url_uq" ON "vacancies" USING btree ("profile_id","source_url") WHERE "vacancies"."source_url" IS NOT NULL AND "vacancies"."archived_at" IS NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "application_events_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('apply.allow_profile_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'application_events is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
