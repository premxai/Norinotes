-- Deleting an account starts in Supabase's sign-in service, whose search_path is `auth` and whose role cannot write to
-- public tables. The evidence trigger that runs in that cascade said plain `users`, reached auth.users, and the whole
-- deletion failed for anyone with a saved career fact. Run it as its owner and always against public.
ALTER FUNCTION public.evidence_after() SECURITY DEFINER SET search_path = public, pg_temp;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.evidence_after() FROM PUBLIC;
