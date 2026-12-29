ALTER TABLE "user" ADD COLUMN "favorite_driver" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "hide_results" boolean DEFAULT false NOT NULL;