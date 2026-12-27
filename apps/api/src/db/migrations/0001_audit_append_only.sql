-- Riwayat perubahan (audit_logs) hanya boleh ditambah: database menolak UPDATE dan DELETE.
CREATE OR REPLACE FUNCTION ona_audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs hanya boleh ditambah (append-only)';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION ona_audit_logs_append_only();
