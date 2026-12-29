-- E12 · Riwayat akses data dengan identitas peserta hanya boleh ditambah: database menolak UPDATE dan DELETE,
-- termasuk oleh admin (sama dengan audit_logs di 0001). Hanya menambah fungsi dan trigger.
CREATE OR REPLACE FUNCTION ona_identity_access_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'identity_access_events hanya boleh ditambah (append-only)';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS identity_access_events_append_only ON identity_access_events;--> statement-breakpoint
CREATE TRIGGER identity_access_events_append_only BEFORE UPDATE OR DELETE ON identity_access_events FOR EACH ROW EXECUTE FUNCTION ona_identity_access_events_append_only();
