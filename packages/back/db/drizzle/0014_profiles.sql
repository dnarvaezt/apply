CREATE TABLE "profiles" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "profiles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_default_uq" ON "profiles" USING btree ("is_default") WHERE "profiles"."is_default";--> statement-breakpoint
INSERT INTO "profiles" ("name", "is_default") VALUES ('Mi perfil', true) ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN "profile_id" integer;--> statement-breakpoint
ALTER TABLE "cvs" ADD COLUMN "profile_id" integer;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "profile_id" integer;--> statement-breakpoint
ALTER TABLE "profile_chunks" ADD COLUMN "profile_id" integer;--> statement-breakpoint
UPDATE "vacancies" SET "profile_id" = (SELECT "id" FROM "profiles" WHERE "is_default" = true LIMIT 1) WHERE "profile_id" IS NULL;--> statement-breakpoint
UPDATE "cvs" SET "profile_id" = (SELECT "id" FROM "profiles" WHERE "is_default" = true LIMIT 1) WHERE "profile_id" IS NULL;--> statement-breakpoint
UPDATE "contacts" SET "profile_id" = (SELECT "id" FROM "profiles" WHERE "is_default" = true LIMIT 1) WHERE "profile_id" IS NULL;--> statement-breakpoint
UPDATE "profile_chunks" SET "profile_id" = (SELECT "id" FROM "profiles" WHERE "is_default" = true LIMIT 1) WHERE "profile_id" IS NULL;--> statement-breakpoint
ALTER TABLE "vacancies" ALTER COLUMN "profile_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "cvs" ALTER COLUMN "profile_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ALTER COLUMN "profile_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_chunks" ALTER COLUMN "profile_id" SET NOT NULL;--> statement-breakpoint
DROP INDEX "profile_chunks_source_chunk_uq";--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cvs" ADD CONSTRAINT "cvs_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_chunks" ADD CONSTRAINT "profile_chunks_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contacts_profile_id_idx" ON "contacts" USING btree ("profile_id");--> statement-breakpoint
CREATE INDEX "cvs_profile_id_idx" ON "cvs" USING btree ("profile_id");--> statement-breakpoint
CREATE INDEX "profile_chunks_profile_id_idx" ON "profile_chunks" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "profile_chunks_profile_source_chunk_uq" ON "profile_chunks" USING btree ("profile_id","source_path","chunk_index");--> statement-breakpoint
CREATE INDEX "vacancies_profile_id_idx" ON "vacancies" USING btree ("profile_id");
