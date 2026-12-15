ALTER TABLE "title_entries" ADD COLUMN "profile_pick" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "entries_profile_pick_idx" ON "title_entries" USING btree ("user_id","media_type","profile_pick");--> statement-breakpoint
ALTER TABLE "title_entries" ADD CONSTRAINT "title_entries_profile_pick_range" CHECK ("title_entries"."profile_pick" between 1 and 5);