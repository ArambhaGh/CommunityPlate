-- 001: login throttling, audit trail and an index for the hot listing query.
-- Purely additive: no existing table or row is changed (CREATE ... IF NOT EXISTS only).
-- Requires MariaDB 10.2+ (bundled with XAMPP). MySQL does not support CREATE INDEX IF NOT EXISTS.

-- Failed and successful logins, used to rate-limit password guessing.
-- 'identifier' is the email/username typed, even if no such account exists, so lockouts leak nothing.
CREATE TABLE IF NOT EXISTS login_attempts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    role VARCHAR(20) NOT NULL,
    identifier VARCHAR(255) NOT NULL,
    ip_address VARCHAR(45) NOT NULL,
    success TINYINT(1) NOT NULL DEFAULT 0,
    attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_login_attempts_role CHECK (role IN ('admin', 'donor', 'recipient')),
    INDEX idx_login_attempts_identifier (role, identifier, attempted_at),
    INDEX idx_login_attempts_ip (ip_address, attempted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Who did what, and to which record. Deliberately has NO foreign keys:
-- an audit row must survive the deletion of the record it describes.
CREATE TABLE IF NOT EXISTS audit_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    actor_role VARCHAR(20) NOT NULL,
    actor_id INT NULL,
    action VARCHAR(50) NOT NULL,
    entity_type VARCHAR(30) NOT NULL,
    entity_id INT NULL,
    details TEXT NULL,
    ip_address VARCHAR(45) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_audit_actor_role CHECK (actor_role IN ('admin', 'donor', 'recipient', 'system', 'anonymous')),
    INDEX idx_audit_entity (entity_type, entity_id),
    INDEX idx_audit_actor (actor_role, actor_id),
    INDEX idx_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Serves "WHERE status = ... AND pickup_end_time > NOW()" (home page, expiry sweep).
CREATE INDEX IF NOT EXISTS idx_donations_status_end ON donations (status, pickup_end_time);
CREATE INDEX IF NOT EXISTS idx_flags_status_created ON flags (status, created_at);
